import type { ShowcaseState, TourChapterProgress } from '@relay/shared';

export type ChapterState = 'todo' | 'started' | 'done' | 'skipped';

/**
 * Where a chapter stands. A tour seen before chapters existed (`seen` with no entry for it) counts as skipped, so
 * nobody who already clicked through the old tour gets it again by itself.
 */
export function chapterState(state: ShowcaseState | undefined, id: string): ChapterState {
  if (!state) return 'todo';
  const own = state.chapters[id];
  if (own) return own.status;
  return state.seen ? 'skipped' : 'todo';
}

/** The step to resume at: only a half-done chapter has one. */
export function resumeStep(state: ShowcaseState | undefined, id: string): number {
  const own = state?.chapters[id];
  return own?.status === 'started' ? own.step : 0;
}

/** The tour opens by itself only while some chapter is untouched and the old flag is not set. */
export function shouldAutoOpen(state: ShowcaseState | undefined, ids: string[]): boolean {
  if (!state || state.seen) return false;
  return ids.some((id) => chapterState(state, id) === 'todo');
}

export const progressOf = (
  status: TourChapterProgress['status'],
  step: number,
  now = Date.now(),
): TourChapterProgress => ({ status, step, at: now });
