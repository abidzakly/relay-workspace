import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FILLER_KEYS, pickFiller, startFillers } from './fillerLines';

describe('pickFiller', () => {
  it('never repeats the line said last', () => {
    for (let i = 0; i < 50; i++) {
      const last = FILLER_KEYS[i % FILLER_KEYS.length]!;
      expect(pickFiller(last)).not.toBe(last);
    }
    expect(pickFiller(null, () => 0.9999)).toBe(FILLER_KEYS[FILLER_KEYS.length - 1]);
  });
});

describe('startFillers', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('says nothing for a quick answer', async () => {
    const said: string[] = [];
    const f = startFillers({ line: () => 'x', speak: async (t) => void said.push(t) });
    await vi.advanceTimersByTimeAsync(3_900);
    await f.stop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(said).toEqual([]);
  });

  it('talks after 4s, then every 10s, and stops with the answer', async () => {
    const said: number[] = [];
    let n = 0;
    const f = startFillers({ line: () => String(++n), speak: async () => void said.push(n) });
    await vi.advanceTimersByTimeAsync(4_000);
    expect(said).toEqual([1]);
    await vi.advanceTimersByTimeAsync(9_900);
    expect(said).toEqual([1]);
    await vi.advanceTimersByTimeAsync(100);
    expect(said).toEqual([1, 2]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(said).toEqual([1, 2, 3]);
    await f.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(said).toEqual([1, 2, 3]);
  });

  it('stop waits for the line being said', async () => {
    let finish: () => void = () => undefined;
    let done = false;
    const f = startFillers({
      line: () => 'x',
      speak: () => new Promise<void>((r) => (finish = r)),
    });
    await vi.advanceTimersByTimeAsync(4_000);
    const stopping = f.stop().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);
    finish();
    await stopping;
    expect(done).toBe(true);
  });
});
