import { z } from 'zod';
import { BranchNameSchema, EpochMsSchema, RepoIdSchema } from './common';

/**
 * Create MR → "Up next": after an MR is made for one branch, the branches that still need one, in the order to make
 * them. Branches built on the branch just sent come first, then the rest without an MR, and last the ones whose parent
 * has no MR yet (Create MR would refuse them until the parent has one).
 */

export const MR_NEXT_REASONS = ['stacked_on_created', 'no_mr', 'parent_without_mr'] as const;
export const MrNextReasonSchema = z.enum(MR_NEXT_REASONS);
export type MrNextReason = z.infer<typeof MrNextReasonSchema>;

export const MrNextQuerySchema = z.object({ repo: RepoIdSchema, after: BranchNameSchema });
export type MrNextQuery = z.infer<typeof MrNextQuerySchema>;

export const MrNextItemSchema = z.object({
  branch: z.string(),
  reason: MrNextReasonSchema,
  /** The direct parent the reason names (`stacked_on_created`, `parent_without_mr`); null otherwise. */
  parentBranch: z.string().nullable(),
  /** When the branch was started; null = GitLab gave no date. */
  createdAt: EpochMsSchema.nullable(),
  /** `first_commit` = authored date of the oldest commit of the branch's own (above its parent). */
  createdAtSource: z.enum(['first_commit']),
  /** The branch's own commits (above its parent, or above the base). */
  commitCount: z.number().int().nonnegative(),
  card: z.object({ title: z.string() }).nullable(),
});
export type MrNextItem = z.infer<typeof MrNextItemSchema>;

export const MrNextResultSchema = z.object({
  repoId: RepoIdSchema,
  after: z.string(),
  items: z.array(MrNextItemSchema),
  /** More branches were waiting than were checked. */
  truncated: z.boolean(),
});
export type MrNextResult = z.infer<typeof MrNextResultSchema>;
