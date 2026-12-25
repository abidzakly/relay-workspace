import { describe, expect, it } from 'vitest';
import type { PreviewCandidate } from '@relay/shared';
import { effectiveKeys, isCheckedByDefault, moveKey, picksOf, stepChecked } from './previewOrder';

const keys = ['a', 'b', 'c', 'd'];

describe('moveKey', () => {
  it('moves a key to an index', () => {
    expect(moveKey(keys, 'a', 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveKey(keys, 'd', 0)).toEqual(['d', 'a', 'b', 'c']);
  });

  it('leaves the list alone for an unknown key or an index out of range', () => {
    expect(moveKey(keys, 'x', 1)).toEqual(keys);
    expect(moveKey(keys, 'a', 9)).toEqual(keys);
  });
});

describe('stepChecked', () => {
  const checked = (k: string) => k !== 'b';

  it('moves past the next checked row, skipping unchecked ones', () => {
    expect(stepChecked(keys, 'c', -1, checked)).toEqual(['c', 'a', 'b', 'd']);
    expect(stepChecked(keys, 'a', 1, checked)).toEqual(['b', 'c', 'a', 'd']);
  });

  it('stays at the ends', () => {
    expect(stepChecked(keys, 'a', -1, checked)).toEqual(keys);
    expect(stepChecked(keys, 'd', 1, checked)).toEqual(keys);
  });
});

describe('picksOf', () => {
  it('sends the checked items in list order, MRs by number and branches by name', () => {
    const byKey = new Map<string, Pick<PreviewCandidate, 'kind' | 'iid' | 'branch'>>([
      ['feat-a', { kind: 'mr', iid: 1, branch: 'feat-a' }],
      ['spike', { kind: 'branch', iid: null, branch: 'spike' }],
      ['off', { kind: 'branch', iid: null, branch: 'off' }],
    ]);
    expect(picksOf(['spike', 'off', 'feat-a'], byKey, (k) => k !== 'off')).toEqual([
      { kind: 'branch', name: 'spike' },
      { kind: 'mr', iid: 1 },
    ]);
  });
});

describe('effectiveKeys', () => {
  const items = [
    { branch: 'b', order: 2 },
    { branch: 'a', order: 1 },
    { branch: 'c', order: 3 },
  ];

  it('follows the default order without a custom one', () => {
    expect(effectiveKeys(items, null)).toEqual(['a', 'b', 'c']);
  });

  it('keeps the custom order, drops vanished keys and adds new ones at the end', () => {
    expect(effectiveKeys(items, ['c', 'gone', 'a'])).toEqual(['c', 'a', 'b']);
  });
});

describe('isCheckedByDefault', () => {
  it('checks open MRs that are not drafts only', () => {
    expect(isCheckedByDefault({ kind: 'mr', draft: false })).toBe(true);
    expect(isCheckedByDefault({ kind: 'mr', draft: true })).toBe(false);
    expect(isCheckedByDefault({ kind: 'branch', draft: false })).toBe(false);
  });
});
