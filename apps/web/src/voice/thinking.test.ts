import { describe, expect, it, vi } from 'vitest';
import { interruptedFor, thinkUntilCut } from './thinking';

describe('thinkUntilCut', () => {
  it('gives the answer when nobody cuts in, and a later cut does nothing', async () => {
    const cancel = vi.fn(async () => undefined);
    const t = thinkUntilCut(Promise.resolve('hi'), { cancel });
    expect(await t.result).toEqual({ answer: 'hi' });
    t.cut('name');
    expect(cancel).not.toHaveBeenCalled();
  });

  it('a cut ends the wait at once, stops the turn once, and drops the late answer', async () => {
    let answer!: (v: string) => void;
    const asked = new Promise<string>((r) => (answer = r));
    const cancel = vi.fn(async () => undefined);
    const onCut = vi.fn();
    const t = thinkUntilCut(asked, { cancel, onCut });
    t.cut('stop');
    t.cut('name');
    expect(await t.result).toEqual({ cut: 'stop' });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(onCut).toHaveBeenCalledWith('stop');
    answer('late');
    expect(await t.result).toEqual({ cut: 'stop' });
  });

  it('swallows the failure of an answer that was cut, and of the cancel itself', async () => {
    let fail!: (e: Error) => void;
    const asked = new Promise<string>((_, j) => (fail = j));
    const t = thinkUntilCut(asked, { cancel: () => Promise.reject(new Error('offline')) });
    t.cut('skip');
    fail(new Error('aborted'));
    expect(await t.result).toEqual({ cut: 'skip' });
  });

  it('passes a failure on when nobody cut in', async () => {
    const t = thinkUntilCut(Promise.reject(new Error('boom')), { cancel: async () => undefined });
    await expect(t.result).rejects.toThrow('boom');
  });
});

describe('interruptedFor', () => {
  it('tells the next ask what was cut or stopped', () => {
    expect(interruptedFor(null, null)).toBeUndefined();
    expect(interruptedFor('I found two', null)).toEqual({ spoken: 'I found two' });
    expect(interruptedFor(null, 'merge my MR')).toEqual({ spoken: '', asked: 'merge my MR' });
  });
});
