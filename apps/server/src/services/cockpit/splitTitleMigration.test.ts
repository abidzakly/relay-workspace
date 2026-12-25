import type { CockpitSession } from '@relay/shared';
import { describe, expect, it, vi } from 'vitest';
import { SessionSplits } from './sessionSplits';
import { stripSplitSuffix, stripSplitTitles } from './splitTitleMigration';

const memory = () => {
  let v: unknown;
  return { load: () => v, save: (x: unknown) => void (v = x) };
};

const s = (id: string, title: string, chat = false) =>
  ({ id, title, ...(chat ? { chat: {} } : {}) }) as unknown as CockpitSession;

describe('stripSplitTitles', () => {
  it('renames split parts once, on the host and in the split links', async () => {
    const splits = new SessionSplits(memory());
    splits.link('plan', { id: 'a', title: 'List' }, { id: 'b', title: 'List · run' });
    splits.link('fresh', { id: 'b', title: 'List · run' }, { id: 'c', title: 'List · cont.' });
    const sessionUpdate = vi.fn(async () => ({}) as CockpitSession);
    let done = false;
    const run = () =>
      stripSplitTitles({
        sessions: [
          s('a', 'List'),
          s('b', 'List · run'),
          s('c', 'List · cont.', true),
          s('x', 'Odd · run'),
        ],
        host: { sessionUpdate },
        splits,
        done: () => done,
        markDone: () => (done = true),
        warn: () => {},
      });
    expect(await run()).toBe(2);
    expect(sessionUpdate).toHaveBeenCalledWith('b', { title: 'List', titleSource: 'user' });
    expect(sessionUpdate).toHaveBeenCalledWith('c', {
      title: 'List',
      chat: { titleSource: 'user' },
    });
    // Not in a split: a name the user chose is left alone.
    expect(sessionUpdate).not.toHaveBeenCalledWith('x', expect.anything());
    expect(splits.get('a')?.to?.title).toBe('List');
    expect(splits.get('c')?.from?.title).toBe('List');
    expect(await run()).toBe(0);
    expect(sessionUpdate).toHaveBeenCalledTimes(2);
  });

  it('strips only a trailing suffix', () => {
    expect(stripSplitSuffix('A · cont.')).toBe('A');
    expect(stripSplitSuffix('A · run more')).toBe('A · run more');
  });
});
