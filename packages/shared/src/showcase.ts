import { z } from 'zod';

/** Where a tour chapter stands: untouched chapters have no entry at all. */
export const TOUR_CHAPTER_STATUSES = ['started', 'done', 'skipped'] as const;
export const TourChapterStatusSchema = z.enum(TOUR_CHAPTER_STATUSES);
export type TourChapterStatus = z.infer<typeof TourChapterStatusSchema>;

/** A chapter id: a short slug such as `cockpit`. Ids come from the client's chapter list, so only the shape is checked. */
export const TourChapterIdSchema = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z][a-z0-9-]*$/);

export const TourChapterProgressSchema = z.object({
  status: TourChapterStatusSchema,
  /** The step to resume at when the chapter is `started`. */
  step: z.number().int().min(0).max(100).default(0),
  at: z.number().int().nonnegative(),
});
export type TourChapterProgress = z.infer<typeof TourChapterProgressSchema>;

export const TourChaptersSchema = z.record(TourChapterIdSchema, TourChapterProgressSchema);
export type TourChapters = z.infer<typeof TourChaptersSchema>;

/** `GET /api/showcase`: the old one-shot flag plus per-chapter progress. */
export const ShowcaseStateSchema = z.object({
  seen: z.boolean(),
  chapters: TourChaptersSchema,
});
export type ShowcaseState = z.infer<typeof ShowcaseStateSchema>;

/**
 * `PUT /api/showcase`: every field is optional. `chapters` merges per id; `null` forgets a chapter (so it can be
 * replayed from scratch). `seen: false` is not sent by the app, but still clears the flag.
 */
export const ShowcaseUpdateSchema = z.object({
  seen: z.boolean().optional(),
  chapters: z.record(TourChapterIdSchema, TourChapterProgressSchema.nullable()).optional(),
});
export type ShowcaseUpdate = z.infer<typeof ShowcaseUpdateSchema>;
