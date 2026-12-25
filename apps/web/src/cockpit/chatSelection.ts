import { useEffect } from 'react';
import { create } from 'zustand';

/**
 * Picking several rows in the Cockpit sidebar: Cmd/Ctrl-click adds or removes one, Shift-click takes the rows from the
 * last one picked, Esc lets go. Chats and workspace sessions are picked apart (their actions differ): picking one kind
 * lets go of the other.
 */

export type SelectionScope = 'chats' | 'work';

export interface Selection {
  ids: readonly string[];
  /** The row a Shift-click counts from. */
  anchor: string | null;
  scope: SelectionScope | null;
}

export const EMPTY: Selection = { ids: [], anchor: null, scope: null };

/** The selection after a modified click on `id`. `order`: the rows of that kind as the sidebar shows them. */
export function nextSelection(
  cur: Selection,
  id: string,
  scope: SelectionScope,
  mod: { range: boolean },
  order: readonly string[],
): Selection {
  const same = cur.scope === scope;
  const ids = same ? [...cur.ids] : [];
  const from = same ? cur.anchor : null;
  if (mod.range && from && order.includes(from) && order.includes(id)) {
    const a = order.indexOf(from);
    const b = order.indexOf(id);
    const span = order.slice(Math.min(a, b), Math.max(a, b) + 1);
    return { ids: [...new Set([...ids, ...span])], anchor: from, scope };
  }
  const at = ids.indexOf(id);
  if (at >= 0) ids.splice(at, 1);
  else ids.push(id);
  return ids.length > 0 ? { ids, anchor: id, scope } : EMPTY;
}

/** Whether a click picks rows instead of opening one. */
export const isPickClick = (e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) =>
  e.metaKey || e.ctrlKey || e.shiftKey;

interface SelectionStore extends Selection {
  pick: (
    id: string,
    scope: SelectionScope,
    e: { shiftKey: boolean },
    order: readonly string[],
  ) => void;
  /** "Select all" of a group. */
  setAll: (ids: readonly string[], scope: SelectionScope) => void;
  clear: () => void;
  /** A row asked to open its name field (Rename with one row picked). */
  renaming: string | null;
  rename: (id: string | null) => void;
}

export const useSelection = create<SelectionStore>((set) => ({
  ...EMPTY,
  renaming: null,
  pick: (id, scope, e, order) =>
    set((s) => nextSelection(s, id, scope, { range: e.shiftKey }, order)),
  setAll: (ids, scope) =>
    set(ids.length > 0 ? { ids: [...ids], anchor: ids[0] ?? null, scope } : EMPTY),
  clear: () => set(EMPTY),
  rename: (id) => set({ renaming: id }),
}));

/** Rows that are gone (deleted, ended) leave the selection. */
export function useDropMissing(present: readonly string[]): void {
  const key = present.join(',');
  useEffect(() => {
    const s = useSelection.getState();
    if (s.ids.length === 0) return;
    const kept = s.ids.filter((id) => present.includes(id));
    if (kept.length !== s.ids.length) {
      useSelection.setState(kept.length > 0 ? { ids: kept } : EMPTY);
    }
    // `key` stands for `present`: a new array of the same ids is no change.
  }, [key]);
}
