import { describe, expect, it, vi } from 'vitest';
import type { SessionStartInput } from '@relay/shared';
import { AppLogHelp, appLogFixPrompt, runLine, type AppLogHelpDeps } from './appLogHelp';

const LOG = [
  'Launching lib/main_development.dart on emulator-5554 in debug mode...',
  'I/flutter (13655): receiveDataWhenStatusError: true',
  "lib/main.dart:3:1: Error: Undefined name 'x'.",
  'FAILURE: Build failed with an exception.',
  '',
].join('\n');

const run = {
  id: 'run-12345678',
  workspaceId: 'ws1',
  kind: 'flutter',
  title: 'Run · development · emulator-5554',
  state: 'exited',
  exitCode: 1,
};

function deps(over: Partial<AppLogHelpDeps['sessions']> = {}) {
  const runStarts = new Map<string, SessionStartInput>([
    [
      run.id,
      { workspaceId: 'ws1', kind: 'flutter', deviceId: 'emulator-5554', flavor: 'development' },
    ],
  ]);
  const sessions = {
    list: vi.fn(async () => [run]),
    replayLog: vi.fn(async () => `\x1b[1m${LOG}\x1b[0m`),
    saveWorkspaceAttachments: vi.fn(async () => ['/ws/.git/relay-attachments/g/app-log.txt']),
    sendToAgent: vi.fn(async () => ({ sessionId: 'agent-1234567' })),
    start: vi.fn(async () => ({ id: 'run-new-1234' })),
    kill: vi.fn(async () => undefined),
    runStarts,
    ...over,
  } as unknown as AppLogHelpDeps['sessions'];
  const ai = {
    run: vi.fn(async () => ({
      output: {
        title: ' Build breaks ',
        severity: 'major',
        description: 'd',
        steps: 's',
        expected: 'e',
        actual: 'a',
      },
    })),
  } as unknown as AppLogHelpDeps['ai'];
  return { sessions, ai };
}

describe('appLogFixPrompt', () => {
  it('names the run, the failure, the errors, the tail and the whole log file', () => {
    const p = appLogFixPrompt({
      run: 'flutter run -d emulator-5554 --flavor development',
      failure: 'FAILURE: Build failed with an exception.',
      exitCode: 1,
      errors: "lib/main.dart:3:1: Error: Undefined name 'x'.",
      tail: 'last lines',
      logPath: '/ws/app-log.txt',
    });
    expect(p).toContain('flutter run -d emulator-5554 --flavor development');
    expect(p).toContain('It failed with: FAILURE: Build failed');
    expect(p).toContain("Undefined name 'x'");
    expect(p).toContain('The whole log is in /ws/app-log.txt. Read further back');
    expect(p).toContain('Do not start the app yourself');
  });

  it('falls back to the exit code', () => {
    const p = appLogFixPrompt({
      run: 'r',
      failure: null,
      exitCode: 2,
      errors: '',
      tail: '',
      logPath: null,
    });
    expect(p).toContain('exit code 2');
    expect(p).not.toContain('The whole log is in');
  });
});

describe('runLine', () => {
  it('writes the run as its command', () => {
    expect(
      runLine(run as never, {
        workspaceId: 'ws1',
        kind: 'flutter',
        deviceId: 'd1',
        mode: 'profile',
        ios: true,
      }),
    ).toBe('flutter run -d d1 --profile (iOS)');
    expect(runLine(run as never)).toBe('flutter run: Run · development · emulator-5554');
  });
});

describe('AppLogHelp', () => {
  it('sends a failed run to the agent with the log saved as a file', async () => {
    const d = deps();
    const r = await new AppLogHelp(d).fix(run.id, { repo: 'app', branch: 'feat/x' });
    expect(r).toEqual({ workspaceId: 'ws1', sessionId: 'agent-1234567' });
    const [ws, files] = (d.sessions.saveWorkspaceAttachments as ReturnType<typeof vi.fn>).mock
      .calls[0]!;
    expect(ws).toBe('ws1');
    expect(Buffer.from(files[0].dataBase64, 'base64').toString()).not.toContain('\x1b');
    const [, prompt, opts] = (d.sessions.sendToAgent as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(prompt).toContain('--flavor development');
    expect(prompt).toContain('/ws/.git/relay-attachments/g/app-log.txt');
    expect(prompt).not.toContain('receiveDataWhenStatusError: true\n```');
    expect(opts).toEqual({ returnTo: '/test-bench/app?branch=feat%2Fx' });
  });

  it('refuses a session that is not an app run', async () => {
    const d = deps({ list: vi.fn(async () => [{ ...run, kind: 'claude' }]) } as never);
    await expect(new AppLogHelp(d).fix(run.id)).rejects.toMatchObject({ code: 'not_a_run' });
  });

  it('drafts a finding from the errors', async () => {
    const d = deps();
    const draft = await new AppLogHelp(d).draftFinding(run.id, { repo: 'app', branch: 'b' });
    expect(draft.title).toBe('Build breaks');
    const [template, vars] = (d.ai.run as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(template).toBe('test-log-finding');
    expect(vars.errors).toContain("Undefined name 'x'");
    expect(vars.device).toBe('emulator-5554');
  });

  it('runs again the same way and closes the old run', async () => {
    const d = deps();
    const r = await new AppLogHelp(d).rerun(run.id);
    expect(r).toEqual({ sessionId: 'run-new-1234' });
    expect(d.sessions.kill).toHaveBeenCalledWith(run.id);
    expect(d.sessions.start).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'emulator-5554', flavor: 'development' }),
    );
    await expect(new AppLogHelp(d).rerun('unknown-run-1')).rejects.toMatchObject({
      code: 'rerun_unknown',
    });
  });
});
