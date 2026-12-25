import type { PreviewCandidate, PreviewPick } from '@relay/shared';

/**
 * QA preview picker: the merge order. Every candidate keeps a place in one list (keyed by branch, which is unique);
 * the checked ones, read top to bottom, are what gets merged. Pure, so the dialog stays a thin view.
 */

/** Checked unless the user said otherwise: open MRs that are not drafts. Plain branches start unchecked. */
export const isCheckedByDefault = (c: Pick<PreviewCandidate, 'kind' | 'draft'>) =>
  c.kind === 'mr' && !c.draft;

/** `keys` with `key` moved to `toIndex` (an index in the list before the move). */
export function moveKey(keys: readonly string[], key: string, toIndex: number): string[] {
  const from = keys.indexOf(key);
  if (from === -1 || toIndex < 0 || toIndex >= keys.length || from === toIndex) return [...keys];
  const out = keys.filter((k) => k !== key);
  out.splice(toIndex, 0, key);
  return out;
}

/** One step up (-1) or down (+1) among the checked items: past the next checked neighbour, skipping unchecked rows. */
export function stepChecked(
  keys: readonly string[],
  key: string,
  dir: -1 | 1,
  isChecked: (key: string) => boolean,
): string[] {
  const from = keys.indexOf(key);
  if (from === -1) return [...keys];
  for (let i = from + dir; i >= 0 && i < keys.length; i += dir) {
    const other = keys[i];
    if (other !== undefined && isChecked(other)) return moveKey(keys, key, i);
  }
  return [...keys];
}

/** The checked candidates in list order, as the request sends them. */
export function picksOf(
  keys: readonly string[],
  byKey: ReadonlyMap<string, Pick<PreviewCandidate, 'kind' | 'iid' | 'branch'>>,
  isChecked: (key: string) => boolean,
): PreviewPick[] {
  return keys.flatMap((k): PreviewPick[] => {
    const c = byKey.get(k);
    if (!c || !isChecked(k)) return [];
    return c.kind === 'mr' && c.iid !== null
      ? [{ kind: 'mr', iid: c.iid }]
      : [{ kind: 'branch', name: c.branch }];
  });
}

/**
 * The list order: the user's when there is one (candidates that vanished on a refetch dropped, new ones added at
 * their default place at the end), otherwise the server's default order.
 */
export function effectiveKeys(
  items: readonly Pick<PreviewCandidate, 'branch' | 'order'>[],
  custom: readonly string[] | null,
): string[] {
  const byDefault = [...items].sort((a, b) => a.order - b.order).map((c) => c.branch);
  if (!custom) return byDefault;
  const known = new Set(byDefault);
  const kept = custom.filter((k) => known.has(k));
  const seen = new Set(kept);
  return [...kept, ...byDefault.filter((k) => !seen.has(k))];
}
