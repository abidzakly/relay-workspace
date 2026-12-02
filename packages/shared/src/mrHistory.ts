import { z } from 'zod';
import { EpochMsSchema } from './common';

/**
 * MR history for the MR drawer: commits, diff versions (one per push), the activity timeline built from GitLab
 * system notes, and "changed this line in version N" marks on diff threads. READ-ONLY views.
 * Free text here (commit titles, note bodies) is GitLab data: render as text, never translate.
 */

const ShaSchema = z.string().regex(/^[0-9a-f]{7,64}$/i);

/** One diff version of an MR (GitLab `/versions`), numbered from 1 the way GitLab's "version N" counts. */
export const MrVersionSchema = z.object({
  id: z.number().int().positive(),
  number: z.number().int().positive(),
  headSha: ShaSchema,
  baseSha: ShaSchema.nullable(),
  startSha: ShaSchema.nullable(),
  createdAt: EpochMsSchema.nullable(),
});
export type MrVersion = z.infer<typeof MrVersionSchema>;

/** A pair of diff states to compare: GitLab's `diff_id` (the newer version) and `start_sha` (the older head). */
export const VersionRefSchema = z.object({
  diffId: z.number().int().positive(),
  startSha: ShaSchema,
});
export type VersionRef = z.infer<typeof VersionRefSchema>;

/** "X changed this line in version N of the diff" (a system note inside a diff thread). */
export const ThreadLineChangeSchema = z.object({
  noteId: z.number().int().positive(),
  author: z.string().nullable(),
  authorName: z.string().nullable().optional(),
  at: EpochMsSchema,
  /** null = the note did not say which version. */
  version: z.number().int().positive().nullable(),
  compare: VersionRefSchema.nullable(),
});
export type ThreadLineChange = z.infer<typeof ThreadLineChangeSchema>;

export const ACTIVITY_KINDS = [
  'commits_added',
  'approved',
  'unapproved',
  'merged',
  'closed',
  'reopened',
  'draft',
  'ready',
  'review_requested',
  'assigned',
  'title_changed',
  'description_changed',
  'resolved_all',
  'target_changed',
  'mentioned',
  'other',
] as const;
export const ActivityKindSchema = z.enum(ACTIVITY_KINDS);
export type ActivityKind = z.infer<typeof ActivityKindSchema>;

/** One MR event from a GitLab system note. `text` is the raw note body (shown as-is for `other`). */
export const ActivityEventSchema = z.object({
  id: z.number().int().positive(),
  kind: ActivityKindSchema,
  at: EpochMsSchema,
  author: z.string().nullable(),
  authorName: z.string().nullable().optional(),
  avatar: z.string().nullable().optional(),
  /** `commits_added`: how many, and the ones GitLab listed (short SHA + title). */
  count: z.number().int().nonnegative().optional(),
  commits: z.array(z.object({ shortId: z.string(), title: z.string() })).optional(),
  /** "Compare with previous version". */
  compare: VersionRefSchema.nullable().optional(),
  text: z.string(),
});
export type ActivityEvent = z.infer<typeof ActivityEventSchema>;
