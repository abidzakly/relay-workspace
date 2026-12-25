import { describe, expect, it } from 'vitest';
import { ActionQueues, flushStep, lastTurnOutcome } from './actionQueue';

const store = () => {
  let saved: unknown;
  return {
    load: () => saved,
    save: (v: unknown) => {
      saved = v;
    },
  };
};

const ctx = (over: Partial<Parameters<typeof flushStep>[1]> = {}) => ({
  asking: false,
  outcome: 'done' as const,
  confirmed: false,
  first: true,
  ...over,
});

describe('ActionQueues', () => {
  it('keeps items in click order and survives a reload', () => {
    const st = store();
    const q = new ActionQueues(st, () => 1);
    q.add('s', { kind: 'reply', label: 'A', body: 'a' });
    const b = q.add('s', { kind: 'run', label: 'B', body: 'git push' });
    expect(b.risky).toBe(true);
    const again = new ActionQueues(st);
    expect(again.get('s').items.map((i) => i.label)).toEqual(['A', 'B']);
    again.remove('s', b.id);
    expect(again.shift('s')?.label).toBe('A');
    expect(again.view('s')).toBeUndefined();
  });

  it('keeps a reply’s Allow everything mode across a reload, never a command’s', () => {
    const st = store();
    const q = new ActionQueues(st);
    q.add('s', { kind: 'reply', label: 'Go', body: 'Go ahead.', mode: 'acceptEdits' });
    q.add('s', { kind: 'run', label: 'Ls', body: 'ls', mode: 'acceptEdits' });
    const again = new ActionQueues(st);
    expect(again.get('s').items.map((i) => i.mode)).toEqual(['acceptEdits', undefined]);
  });

  it('prunes ended sessions', () => {
    const q = new ActionQueues(store());
    q.add('gone', { kind: 'reply', label: 'A', body: 'a' });
    q.prune(new Set(['other']));
    expect(q.get('gone').items).toEqual([]);
  });
});

describe('flushStep', () => {
  const q = new ActionQueues(store());
  q.add('s', { kind: 'reply', label: 'A', body: 'a' });
  const view = q.get('s');

  it('runs at a clean turn end', () => {
    expect(flushStep(view, ctx())).toMatchObject({ item: { label: 'A' } });
  });

  it('holds on a question, a failed or stopped turn, unless confirmed', () => {
    expect(flushStep(view, ctx({ asking: true }))).toEqual({ hold: 'question' });
    expect(flushStep(view, ctx({ outcome: 'failed' }))).toEqual({ hold: 'failed' });
    expect(flushStep(view, ctx({ outcome: 'stopped' }))).toEqual({ hold: 'failed' });
    expect(flushStep(view, ctx({ asking: true, confirmed: true }))).toMatchObject({
      item: { label: 'A' },
    });
  });

  it('keeps an earlier hold until the user decides', () => {
    expect(flushStep({ ...view, held: 'question' }, ctx())).toEqual({ hold: 'question' });
  });

  it('holds a risky command; a confirm lets only the head run', () => {
    const r = new ActionQueues(store());
    r.add('s', { kind: 'run', label: 'Push', body: 'git push' });
    r.add('s', { kind: 'run', label: 'Reset', body: 'git reset --hard' });
    const v = r.get('s');
    expect(flushStep(v, ctx())).toEqual({ hold: 'risky' });
    expect(flushStep(v, ctx({ confirmed: true }))).toMatchObject({ item: { label: 'Push' } });
    r.shift('s');
    expect(flushStep(r.get('s'), ctx({ confirmed: true, first: false }))).toEqual({
      hold: 'risky',
    });
  });

  it('is done when empty', () => {
    expect(flushStep({ items: [], held: null, last: null }, ctx())).toBeNull();
  });
});

describe('lastTurnOutcome', () => {
  it('reads the last turn event', () => {
    const log = [
      '{"k":"turn","outcome":"failed","at":1}',
      '{"k":"text","text":"hi","at":2}',
      '{"k":"turn","outcome":"done","at":3}',
      '{"k":"text","te',
    ].join('\n');
    expect(lastTurnOutcome(log)).toBe('done');
    expect(lastTurnOutcome('')).toBeNull();
  });
});
