import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearPausedPicks,
  pausedPickCommands,
  readPausedPicks,
  writePausedPicks,
} from './pausedPicks';

describe('pausedPicks', () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the picks per session', () => {
    writePausedPicks('s1', { mode: 'plan', grill: true, model: 'opus' });
    expect(readPausedPicks('s1')).toEqual({ mode: 'plan', grill: true, model: 'opus' });
    expect(readPausedPicks('s2')).toEqual({});
  });

  it('removes an empty write and a cleared session', () => {
    writePausedPicks('s1', { grill: false });
    expect(store.size).toBe(0);
    writePausedPicks('s1', { model: 'haiku' });
    clearPausedPicks('s1');
    expect(store.size).toBe(0);
  });

  it('ignores a broken or odd value', () => {
    store.set('cockpit-paused-picks:s1', '{bad');
    expect(readPausedPicks('s1')).toEqual({});
    store.set(
      'cockpit-paused-picks:s2',
      JSON.stringify({ mode: 'yolo', grill: 1, model: 'sonnet' }),
    );
    expect(readPausedPicks('s2')).toEqual({ model: 'sonnet' });
  });

  it('sends the mode before the model', () => {
    expect(pausedPickCommands({ model: 'opus', mode: 'acceptEdits', grill: true })).toEqual([
      { type: 'mode', mode: 'acceptEdits' },
      { type: 'model', model: 'opus' },
    ]);
    expect(pausedPickCommands({})).toEqual([]);
  });
});
