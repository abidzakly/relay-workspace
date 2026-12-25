import { describe, expect, it, vi } from 'vitest';
import { CockpitSessionService } from './sessionService';

/** One Claude session whose fields the test sets; every notice the service sends is kept. */
function make(quiet?: (id: string) => boolean) {
  const s: Record<string, unknown> = {
    id: 's1',
    kind: 'claude',
    title: 'Fix the table',
    workspaceId: 'w',
    state: 'running',
    waiting: false,
  };
  const notices: { title: string; body: string }[] = [];
  const updates: unknown[] = [];
  const host = {
    sessions: async () => [{ ...s }],
    wsDiff: async () => ({ files: [] }),
    sessionUpdate: vi.fn(async (_id: string, patch: Record<string, unknown>) => {
      updates.push(patch);
      if (patch.seen) s.seen = true;
      return { ...s };
    }),
  };
  const svc = new CockpitSessionService({
    host: host as never,
    workspaces: {
      ref: () => ({}),
      get: () => {
        throw new Error('no workspace');
      },
    } as never,
    log: { warn: () => undefined, debug: () => undefined } as never,
    notifier: { notifyCockpit: (n: { title: string; body: string }) => notices.push(n) } as never,
    pollMs: 3_600_000,
    seenGraceMs: 0,
    ...(quiet ? { quiet } : {}),
  });
  /** The agent's turn ends: as a question (`asking`), or simply done. */
  const endTurn = async (patch: Record<string, unknown>) => {
    await svc.poll();
    Object.assign(s, { state: 'idle', waiting: true, ...patch });
    await svc.poll();
    await new Promise((r) => setTimeout(r, 0));
  };
  return { svc, s, notices, updates, endTurn };
}

describe('turn notices', () => {
  it('always tells you when the agent asks something', async () => {
    const t = make();
    await t.endTurn({ asking: true });
    expect(t.notices.map((n) => n.title)).toEqual(['Fix the table needs you']);
  });

  it('reads a host that does not say why it waits as a question', async () => {
    const t = make();
    await t.endTurn({});
    expect(t.notices.map((n) => n.title)).toEqual(['Fix the table needs you']);
  });

  it('tells you about a finished turn nobody looked at', async () => {
    const t = make();
    await t.endTurn({ asking: false });
    expect(t.notices).toEqual([
      expect.objectContaining({
        title: 'Fix the table finished',
        body: 'The agent finished its turn.',
      }),
    ]);
  });

  it('stays quiet about a finished turn you already saw', async () => {
    const t = make();
    await t.endTurn({ asking: false, seen: true });
    expect(t.notices).toEqual([]);
  });
});

describe('quiet sessions', () => {
  it("never notifies about the voice assistant's chat, finished or asking", async () => {
    const a = make((id) => id === 's1');
    await a.endTurn({ asking: false });
    const b = make((id) => id === 's1');
    await b.endTurn({ asking: true });
    expect([...a.notices, ...b.notices]).toEqual([]);
  });
});

describe('markSeen', () => {
  it('marks a finished turn seen', async () => {
    const t = make();
    Object.assign(t.s, { state: 'idle', waiting: true, asking: false });
    await t.svc.markSeen('s1');
    expect(t.updates).toEqual([{ seen: true }]);
  });

  it('leaves a question, and a working agent, alone', async () => {
    const t = make();
    Object.assign(t.s, { state: 'idle', waiting: true, asking: true });
    await t.svc.markSeen('s1');
    Object.assign(t.s, { state: 'running', waiting: false, asking: false });
    await t.svc.markSeen('s1');
    expect(t.updates).toEqual([]);
  });
});
