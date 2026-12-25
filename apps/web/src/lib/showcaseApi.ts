import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ShowcaseState, ShowcaseUpdate } from '@relay/shared';
import { get, put } from './api';

const KEY = ['showcase'] as const;

/** The feature tour's state (kept on the server, so every browser agrees): the old seen flag and chapter progress. */
export function useShowcase() {
  return useQuery({ queryKey: KEY, queryFn: () => get<ShowcaseState>('/api/showcase') });
}

/** Whether the feature tour was already shown once. */
export const useShowcaseSeen = useShowcase;

/** Merge a change into the server state; the cache moves first, so the tour never waits on the network. */
export function useUpdateShowcase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (update: ShowcaseUpdate) => put<ShowcaseState>('/api/showcase', update),
    onMutate: (update) =>
      qc.setQueryData<ShowcaseState>(KEY, (old) => {
        const base: ShowcaseState = old ?? { seen: false, chapters: {} };
        const chapters = { ...base.chapters };
        for (const [id, p] of Object.entries(update.chapters ?? {})) {
          if (p === null) delete chapters[id];
          else chapters[id] = p;
        }
        return { seen: update.seen ?? base.seen, chapters };
      }),
    onSuccess: (data) => qc.setQueryData(KEY, data),
  });
}

export function useMarkShowcaseSeen() {
  const update = useUpdateShowcase();
  return { ...update, mutate: () => update.mutate({ seen: true }) };
}
