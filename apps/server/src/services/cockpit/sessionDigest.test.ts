import { describe, expect, it, vi } from 'vitest';
import type { PlanPoint } from '@relay/shared';
import { SessionDigestService, turnsOfLog } from './sessionDigest';
import type { SessionView } from './sessionService';

const ev = (k: string, text: string) => JSON.stringify({ k, text });
const log2 = [
  ev('user', 'Add dark mode'),
  ev('text', 'Plan ready.'),
  ev('user', 'Go'),
  ev('text', 'Done.'),
].join('\n');
const log3 = `${log2}\n${ev('user', 'Also the header')}\n${ev('text', 'Changed it.')}`;

const session = {
  id: 'f23f5a01-e76a-422f',
  title: 'Dark mode',
  kind: 'claude',
  state: 'running',
  waiting: true,
  asking: false,
  startedAt: 0,
  cardId: 'card-1',
} as unknown as SessionView;

const plan: PlanPoint = {
  id: 'ask-1',
  title: 'Dark mode plan',
  status: 'approved',
  turnFrom: 1,
  turnTo: 1,
  text: '1. Add a theme switch',
  versions: [],
  decisions: [{ question: 'Q1 - Default?', answer: 'Follow the system' }],
};

function setup(log: { value: string }, run = vi.fn()) {
  const rows = new Map<string, unknown>();
  const svc = new SessionDigestService({
    ai: { run } as never,
    readLog: async () => log.value,
    plans: () => [plan],
    getState: <T>(name: string) => rows.get(name) as T | undefined,
    setState: (name, value) => void rows.set(name, value),
    now: () => 1_000,
  });
  return { svc, run, rows };
}

describe('turnsOfLog', () => {
  it('opens a turn per user message and strips the grill rules', () => {
    const grilled = ev('user', '[Relay grill]\nrules\n[/Relay grill]\n\nShip it');
    const turns = turnsOfLog(`${grilled}\n${ev('text', 'a')}\n${ev('text', 'b')}\nnot json`);
    expect(turns).toEqual([{ n: 1, user: 'Ship it', reply: 'a\n\nb' }]);
  });
});

describe('SessionDigestService', () => {
  it('keeps the summary until the session has new turns', async () => {
    const log = { value: log2 };
    const run = vi.fn().mockResolvedValue({ output: { summary: 'Dark mode added.' } });
    const { svc } = setup(log, run);

    const first = await svc.digest(session, 'relay');
    expect(first).toContain('# Relay session: Dark mode');
    expect(first).toContain('- Workspace: relay');
    expect(first).toContain('## Latest plan (approved): Dark mode plan');
    expect(first).toContain('Q1 - Default? → Follow the system');
    expect(first).toContain('Dark mode added.');
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toBe('session-digest');

    await svc.digest(session, 'relay');
    expect(run).toHaveBeenCalledTimes(1);

    log.value = log3;
    run.mockResolvedValue({ output: { summary: 'Dark mode and header.' } });
    const third = await svc.digest(session, 'relay');
    expect(run).toHaveBeenCalledTimes(2);
    expect(third).toContain('Dark mode and header.');
    expect(third).toContain('- Turns: 3');
  });

  it('falls back to the kept summary, or says why there is none, when the AI fails', async () => {
    const log = { value: log2 };
    const run = vi.fn().mockRejectedValue(new Error('no engine'));
    const { svc, rows } = setup(log, run);
    const none = await svc.digest(session, null);
    expect(none).toContain('The summary could not be made (no engine)');
    expect(none).toContain('1. Add a theme switch');

    rows.set(`session-digest:${session.id}`, { turns: 1, summary: 'Older summary.', at: 5 });
    const stale = await svc.digest(session, null);
    expect(stale).toContain('Older summary.');
    expect(stale).toContain('covers the first 1 turns');
  });
});
