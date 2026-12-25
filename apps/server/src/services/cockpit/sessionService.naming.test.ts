import { describe, expect, it, vi } from 'vitest';
import { CockpitSessionService } from './sessionService';

/** One unnamed chat; the AI answers when the test says so. Every name the service writes is kept. */
function make(ai: 'ok' | 'fails' | 'none' = 'ok') {
  const s: Record<string, unknown> = {
    id: 's1',
    kind: 'claude',
    title: 'Claude 1',
    workspaceId: 'w',
    state: 'running',
    waiting: false,
    chat: { dir: '/x' },
  };
  const updates: Record<string, unknown>[] = [];
  const host = {
    sessions: async () => [structuredClone(s)],
    sessionUpdate: vi.fn(async (_id: string, patch: Record<string, unknown>) => {
      updates.push(patch);
      if (typeof patch.title === 'string') s.title = patch.title;
      if (patch.chat) s.chat = { ...(s.chat as object), ...(patch.chat as object) };
      return structuredClone(s);
    }),
    sessionInput: async () => undefined,
  };
  let answer: (title: string) => void = () => undefined;
  let fail: () => void = () => undefined;
  const run = vi.fn(
    () =>
      new Promise<{ output: { title: string } }>((resolve, reject) => {
        answer = (title) => resolve({ output: { title } });
        fail = () => reject(new Error('limit'));
      }),
  );
  const svc = new CockpitSessionService({
    host: host as never,
    workspaces: { ref: () => ({}), get: () => ({}) } as never,
    log: { warn: () => undefined, debug: () => undefined } as never,
    ...(ai === 'none' ? {} : { ai: { run } as never }),
    pollMs: 3_600_000,
  });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return {
    s,
    updates,
    run,
    settle,
    answer: (t: string) => answer(t),
    fail: () => fail(),
    send: async (text: string) => {
      await svc.prompt('s1', text).catch(() => undefined);
      await settle();
    },
  };
}

const PROMPT = 'Cockpit: pada multi session chat, saya masih bingung taks mana yang sudah di merge';

describe('naming a chat from its first message', () => {
  it('shows the start of the message as a draft at once, then the AI name', async () => {
    const t = make();
    await t.send(PROMPT);
    expect(t.updates[0]).toEqual({
      title: 'Cockpit: pada multi session chat, saya…',
      chat: { titleSource: 'draft' },
    });
    t.answer('Merged task status in sessions');
    await t.settle();
    await t.settle();
    expect(t.updates.at(-1)).toEqual({
      title: 'Merged task status in sessions',
      chat: { titleSource: 'auto' },
    });
  });

  it('keeps the draft as its name when AI fails', async () => {
    const t = make('fails');
    await t.send(PROMPT);
    t.fail();
    await t.settle();
    await t.settle();
    expect(t.updates.at(-1)).toEqual({
      title: 'Cockpit: pada multi session chat, saya…',
      chat: { titleSource: 'auto' },
    });
  });

  it('keeps a name given by hand while AI was naming', async () => {
    const t = make();
    await t.send(PROMPT);
    t.s.chat = { dir: '/x', titleSource: 'user' };
    t.s.title = 'Mine';
    t.answer('Merged task status in sessions');
    await t.settle();
    await t.settle();
    expect(t.updates).toHaveLength(1);
  });

  it('does not name it again from a later message while the draft waits', async () => {
    const t = make();
    await t.send(PROMPT);
    await t.send('push it');
    expect(t.run).toHaveBeenCalledTimes(1);
  });
});
