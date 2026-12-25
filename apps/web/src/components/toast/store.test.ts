import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_VISIBLE, resetToasts, toast, useToastStore, visibleToasts } from './store';

const list = () => useToastStore.getState().toasts;

describe('toast store', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetToasts();
  });
  afterEach(() => {
    resetToasts();
    vi.useRealTimers();
  });

  it('times out by type: success after 4 s, errors stay', () => {
    toast.success('ok');
    toast.error('bad');
    vi.advanceTimersByTime(4001);
    expect(list().map((t) => t.title)).toEqual(['bad']);
    vi.advanceTimersByTime(60_000);
    expect(list()).toHaveLength(1);
  });

  it('collapses the same message into one with a count, and restarts its timer', () => {
    toast.info('webhook');
    vi.advanceTimersByTime(3000);
    toast.info('webhook');
    toast.info('webhook');
    expect(list()).toHaveLength(1);
    expect(list()[0]!.count).toBe(3);
    vi.advanceTimersByTime(3000);
    expect(list()).toHaveLength(1);
    vi.advanceTimersByTime(1100);
    expect(list()).toHaveLength(0);
  });

  it('holds every timer while something holds the queue', () => {
    toast.success('ok');
    vi.advanceTimersByTime(2000);
    useToastStore.getState().hold('hover', true);
    vi.advanceTimersByTime(10_000);
    expect(list()).toHaveLength(1);
    useToastStore.getState().hold('hover', false);
    vi.advanceTimersByTime(1900);
    expect(list()).toHaveLength(1);
    vi.advanceTimersByTime(200);
    expect(list()).toHaveLength(0);
  });

  it('only runs the timers of the toasts on screen', () => {
    for (let i = 0; i < MAX_VISIBLE + 2; i++) toast.success(`n${i}`);
    expect(visibleToasts(list())).toHaveLength(MAX_VISIBLE);
    vi.advanceTimersByTime(4001);
    // The visible three went; the two that waited now get their turn.
    expect(list().map((t) => t.title)).toEqual(['n0', 'n1']);
    vi.advanceTimersByTime(4001);
    expect(list()).toHaveLength(0);
  });

  it('turns a promise toast into its answer in place', async () => {
    let done!: (v: number) => void;
    const p = new Promise<number>((r) => (done = r));
    void toast.promise(p, { loading: 'merging', success: (v) => `merged ${v}`, error: 'failed' });
    const id = list()[0]!.id;
    expect(list()[0]!.type).toBe('loading');
    vi.advanceTimersByTime(60_000);
    expect(list()).toHaveLength(1);
    done(7);
    await vi.runAllTicks();
    await Promise.resolve();
    expect(list()[0]).toMatchObject({ id, type: 'success', title: 'merged 7' });
    vi.advanceTimersByTime(4001);
    expect(list()).toHaveLength(0);
  });
});
