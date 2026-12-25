import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAskDraft, readAskDraft, writeAskDraft } from './askDraft';

describe('askDraft', () => {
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

  it('keeps picks, Other text and the discuss text per session and ask', () => {
    writeAskDraft('s1', 'a1', { picked: { Q1: ['Yes'] }, other: { Q2: 'mine' }, discuss: 'hm' });
    expect(readAskDraft('s1', 'a1')).toEqual({
      picked: { Q1: ['Yes'] },
      other: { Q2: 'mine' },
      discuss: 'hm',
    });
    expect(readAskDraft('s2', 'a1')).toBeNull();
  });

  it('removes an empty draft and a cleared one', () => {
    writeAskDraft('s1', 'a1', { picked: { Q1: ['Yes'] }, other: {}, discuss: null });
    writeAskDraft('s1', 'a1', { picked: { Q1: [] }, other: { Q2: '' }, discuss: null });
    expect(store.size).toBe(0);
    writeAskDraft('s1', 'a1', { picked: {}, other: {}, discuss: '' });
    clearAskDraft('s1', 'a1');
    expect(readAskDraft('s1', 'a1')).toBeNull();
  });

  it('ignores a broken or odd value', () => {
    store.set('cockpit-ask-draft:s1:a1', '{bad');
    expect(readAskDraft('s1', 'a1')).toBeNull();
    store.set('cockpit-ask-draft:s1:a2', JSON.stringify({ picked: { Q1: [1, 'x'] }, other: 3 }));
    expect(readAskDraft('s1', 'a2')).toEqual({ picked: { Q1: ['x'] }, other: {}, discuss: null });
  });
});
