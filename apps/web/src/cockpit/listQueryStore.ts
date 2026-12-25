import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { DEFAULT_QUERY, type ListQuery } from './listQuery';

/**
 * Each list's search, filters and sort in this browser (`relay-list-query`), apart for the Cockpit and for each of the
 * bubble's tabs. The search text is not kept across reloads.
 */
export type ListQueryKey = 'cockpit' | 'bubbleRunning' | 'bubbleChats';

interface ListQueryState {
  queries: Record<ListQueryKey, ListQuery>;
  set: (key: ListQueryKey, patch: Partial<ListQuery>) => void;
  reset: (key: ListQueryKey) => void;
}

const fresh = (): Record<ListQueryKey, ListQuery> => ({
  cockpit: DEFAULT_QUERY,
  bubbleRunning: DEFAULT_QUERY,
  bubbleChats: DEFAULT_QUERY,
});

export const useListQueryStore = create<ListQueryState>()(
  persist(
    (set) => ({
      queries: fresh(),
      set: (key, patch) =>
        set((s) => ({ queries: { ...s.queries, [key]: { ...s.queries[key], ...patch } } })),
      // Filters, sort and grouping back to the defaults; the search text stays.
      reset: (key) =>
        set((s) => ({
          queries: { ...s.queries, [key]: { ...DEFAULT_QUERY, text: s.queries[key].text } },
        })),
    }),
    {
      name: 'relay-list-query',
      version: 1,
      partialize: (s) => ({
        queries: Object.fromEntries(
          Object.entries(s.queries).map(([k, q]) => [k, { ...q, text: '' }]),
        ) as Record<ListQueryKey, ListQuery>,
      }),
      // A saved query from an older build gains the fields added since.
      merge: (saved, cur) => {
        const q: Partial<Record<ListQueryKey, Partial<ListQuery>>> =
          (saved as { queries?: Partial<Record<ListQueryKey, Partial<ListQuery>>> } | undefined)
            ?.queries ?? {};
        const out = fresh();
        for (const k of Object.keys(out) as ListQueryKey[]) {
          out[k] = { ...DEFAULT_QUERY, ...(q[k] ?? {}), text: '' };
        }
        return { ...cur, queries: out };
      },
    },
  ),
);

export const useListQuery = (key: ListQueryKey): ListQuery =>
  useListQueryStore((s) => s.queries[key]);
