import {
  scanLog,
  stripAnsi,
  type CardStartAttachment,
  type LogErrorBlock,
  type LogFindingDraft,
  type SessionStartInput,
} from '@relay/shared';
import { ActionError } from '../actionError';
import type { AiService } from '../ai/aiService';
import type { CockpitSessionService, SessionView } from '../cockpit/sessionService';
import type { TestBenchService } from './testBench';

/**
 * AI help on an app run's log (`flutter run`, a web dev server), in the Test Bench log drawer and the Cockpit Run tab:
 * a failed run goes to the workspace's coding agent ("Fix with AI"), errors of an app that still runs become a drafted
 * finding ("Add as finding"), and "Run again" starts the run the same way.
 */

/** Lines of the log the agent gets in the prompt; the whole log is a file it may read further back in. */
export const FIX_TAIL_LINES = 200;
const DRAFT_TAIL_LINES = 100;
/** The log file and the prompt keep the end of a long run. */
const LOG_MAX_CHARS = 2_000_000;
const LOG_MAX_BYTES = 4_500_000;
const ERRORS_MAX_CHARS = 24_000;

export interface AppLogHelpDeps {
  sessions: Pick<
    CockpitSessionService,
    | 'list'
    | 'replayLog'
    | 'sendToAgent'
    | 'saveWorkspaceAttachments'
    | 'start'
    | 'kill'
    | 'runStarts'
  >;
  ai: Pick<AiService, 'run'>;
  bench?: Pick<TestBenchService, 'state' | 'cardOf'>;
}

/** Where the request came from: the Test Bench page of this branch, so the agent's notice links back to it. */
export interface BenchRef {
  repo: string;
  branch: string;
}

/** The run as one line: kind, device, flavor, mode, script. */
export function runLine(s: Pick<SessionView, 'kind' | 'title'>, opts?: SessionStartInput): string {
  if (!opts) return `${s.kind} run: ${s.title}`;
  if (opts.kind === 'web')
    return `web dev server${opts.script ? ` (npm script "${opts.script}")` : ''}`;
  return [
    `flutter run -d ${opts.deviceId ?? '?'}`,
    opts.flavor ? `--flavor ${opts.flavor}` : null,
    opts.mode && opts.mode !== 'debug' ? `--${opts.mode}` : null,
    opts.ios ? '(iOS)' : null,
  ]
    .filter(Boolean)
    .join(' ');
}

export function errorsText(blocks: readonly LogErrorBlock[]): string {
  const text = blocks.map((b) => (b.count > 1 ? `(${b.count}×)\n${b.text}` : b.text)).join('\n\n');
  return text.length > ERRORS_MAX_CHARS ? `…\n${text.slice(-ERRORS_MAX_CHARS)}` : text;
}

const tail = (log: string, n: number): string => log.split('\n').slice(-n).join('\n');

/** The agent's prompt for a run that failed. Pure; exported for tests. */
export function appLogFixPrompt(i: {
  run: string;
  failure: string | null;
  exitCode: number | null;
  errors: string;
  tail: string;
  logPath: string | null;
}): string {
  const why = i.failure
    ? `It failed with: ${i.failure}`
    : `It ended with exit code ${i.exitCode ?? 'unknown'}.`;
  return `The app run below failed. Find the cause and fix it in the code.

Run: ${i.run}
${why}

Errors found in the log:
\`\`\`
${i.errors || '(none detected: read the log)'}
\`\`\`

The last ${FIX_TAIL_LINES} lines of the log:
\`\`\`
${i.tail}
\`\`\`
${
  i.logPath
    ? `\nThe whole log is in ${i.logPath}. Read further back in it when the lines above do not explain the failure.\n`
    : ''
}
- Fix the cause, not the symptom. Keep the change small and stay on this branch.
- Do not start the app yourself: Relay runs it again when you finish.
- Do not commit or push unless I ask. When done, say in one or two sentences what was wrong and what you changed.`;
}

export class AppLogHelp {
  constructor(private readonly d: AppLogHelpDeps) {}

  private async run(sessionId: string): Promise<SessionView> {
    const s = (await this.d.sessions.list()).find((x) => x.id === sessionId);
    if (!s) throw new ActionError(404, 'session_not_found', 'That run is gone.');
    if (s.kind !== 'flutter' && s.kind !== 'web') {
      throw new ActionError(409, 'not_a_run', 'Only an app run’s log can be sent.');
    }
    return s;
  }

  private async log(s: SessionView): Promise<string> {
    const raw = stripAnsi(await this.d.sessions.replayLog(s.id, 2_000));
    return raw.length > LOG_MAX_CHARS ? raw.slice(-LOG_MAX_CHARS) : raw;
  }

  /** "Fix with AI": the failed run's errors, its last lines and the whole log as a file, to the workspace's agent. */
  async fix(
    sessionId: string,
    from?: BenchRef,
  ): Promise<{ workspaceId: string; sessionId: string }> {
    const s = await this.run(sessionId);
    const log = await this.log(s);
    const { blocks, failure } = scanLog(log);
    let logPath: string | null = null;
    try {
      let bytes = Buffer.from(log, 'utf8');
      // Attachments stop at 5 MB.
      if (bytes.length > LOG_MAX_BYTES) bytes = bytes.subarray(bytes.length - LOG_MAX_BYTES);
      const file: CardStartAttachment = {
        name: 'app-log.txt',
        dataBase64: bytes.toString('base64'),
      };
      const [saved] = await this.d.sessions.saveWorkspaceAttachments(s.workspaceId, [file], s.id);
      logPath = saved ?? null;
    } catch {
      /* the tail in the prompt is still enough to start */
    }
    const prompt = appLogFixPrompt({
      run: runLine(s, this.d.sessions.runStarts.get(s.id)),
      failure,
      exitCode: s.exitCode,
      errors: errorsText(blocks),
      tail: tail(log, FIX_TAIL_LINES),
      logPath: logPath ?? null,
    });
    const returnTo = from
      ? `/test-bench/${from.repo}?branch=${encodeURIComponent(from.branch)}`
      : undefined;
    const sent = await this.d.sessions.sendToAgent(
      s.workspaceId,
      prompt,
      returnTo ? { returnTo } : {},
    );
    return { workspaceId: s.workspaceId, sessionId: sent.sessionId };
  }

  /** "Add as finding": a finding drafted from the errors of an app that still runs, for the tester to review. */
  async draftFinding(sessionId: string, from: BenchRef): Promise<LogFindingDraft> {
    const s = await this.run(sessionId);
    const log = await this.log(s);
    const { blocks } = scanLog(log);
    if (!blocks.length) throw new ActionError(409, 'no_errors', 'The log shows no errors.');
    const st = await this.d.bench?.state(from.repo, from.branch).catch(() => null);
    const ac = (st?.body?.ac ?? []).map((a) => `- ${a.text}`).join('\n');
    const opts = this.d.sessions.runStarts.get(s.id);
    const { output } = await this.d.ai.run('test-log-finding', {
      run: runLine(s, opts),
      device: opts?.deviceId ?? (s.kind === 'web' ? 'the browser' : 'the device'),
      ac: ac || '(none)',
      errors: errorsText(blocks),
      log: tail(log, DRAFT_TAIL_LINES),
    });
    return {
      title: output.title.trim().slice(0, 200),
      severity: output.severity,
      description: output.description.trim(),
      steps: output.steps.trim(),
      expected: output.expected.trim(),
      actual: output.actual.trim(),
    };
  }

  /** Whether the branch has a Test Bench card: the Cockpit offers "Add as finding" only then. Reads nothing else. */
  hasCard(from: BenchRef): boolean {
    return !!this.d.bench?.cardOf(from.branch, from.repo);
  }

  /** "Run again": the same run (device, flavor, mode or script) as a new session; the old one is closed. */
  async rerun(sessionId: string): Promise<{ sessionId: string }> {
    const opts = this.d.sessions.runStarts.get(sessionId);
    if (!opts) {
      throw new ActionError(
        409,
        'rerun_unknown',
        'Relay restarted since this run began. Start it again from the run controls.',
      );
    }
    await this.d.sessions.kill(sessionId).catch(() => undefined);
    this.d.sessions.runStarts.delete(sessionId);
    const s = await this.d.sessions.start(opts);
    return { sessionId: s.id };
  }
}
