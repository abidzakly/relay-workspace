import { useCallback } from 'react';
import { useShowcase, useUpdateShowcase } from '@/lib/showcaseApi';
import { emit } from '@/lib/reward/engine';
import { chapterState, progressOf, resumeStep, type ChapterState } from './progress';

/** Read and write one chapter's progress. Finishing a chapter is a small cosmetic reward, once (never XP). */
export function useTourProgress() {
  const state = useShowcase().data;
  const update = useUpdateShowcase();

  const stateOf = useCallback((id: string): ChapterState => chapterState(state, id), [state]);
  const resumeOf = useCallback((id: string) => resumeStep(state, id), [state]);
  const save = useCallback(
    (id: string, status: 'started' | 'done' | 'skipped', step = 0) => {
      update.mutate({ chapters: { [id]: progressOf(status, step) } });
      if (status === 'done') emit({ level: 'tick', key: `tour:${id}` });
    },
    [update],
  );
  /** Forget a chapter so it plays from its first step again (replay). */
  const reset = useCallback((id: string) => update.mutate({ chapters: { [id]: null } }), [update]);

  return { state, stateOf, resumeOf, save, reset };
}
