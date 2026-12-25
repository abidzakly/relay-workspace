import { z } from 'zod';
import { BranchNameSchema, EpochMsSchema, ReviewRepoIdSchema } from './common';
import { ApprovalModeSchema } from './config';
import { DiscussionNoteSchema, InboxMrSchema, MR_FILE_KINDS } from './inbox';
import { REPLY_BODY_MAX } from './mrActions';
import { MrVersionSchema } from './mrHistory';

/**
 * Code Reviewer. READ endpoints plus one write:
 *   GET  /api/repos/:repo/branches?search=        branch picker
 *   GET  /api/review/:repo/mr/:iid                an MR's full diff + positioned discussions (live GitLab read)
 *   GET  /api/review/:repo/compare?from=&to=      two branches (GitLab compare)
 *   POST /api/mrs/:repo/:iid/comment              a new diff comment on a line (guardedWrite: dry-run + audit)
 * Diff text and notes are user content: the client renders them as text, never as HTML.
 */

/** One diff file can be huge (minified bundles, lockfiles): past this the text is dropped and `tooLarge` is set. */
export const DIFF_TEXT_MAX = 400_000;

export const DiffFileSchema = z.object({
  path: z.string(),
  oldPath: z.string().nullable(),
  kind: z.enum(MR_FILE_KINDS),
  /** Unified diff text (hunks only, GitLab style, no `diff --git` header); null when binary / too large / collapsed. */
  diff: z.string().nullable(),
  binary: z.boolean(),
  /** GitLab (or we) refused to return the diff text because it is too big. */
  tooLarge: z.boolean(),
  /** GitLab collapsed the diff (big but not too big): text is absent from this response. */
  collapsed: z.boolean(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
});
export type DiffFile = z.infer<typeof DiffFileSchema>;

export const DiffRefsSchema = z.object({
  baseSha: z.string(),
  startSha: z.string(),
  headSha: z.string(),
});
export type DiffRefs = z.infer<typeof DiffRefsSchema>;

/** A line in a diff. `newLine` only = added line, `oldLine` only = removed line, both = context line. */
export const ReviewPositionSchema = z
  .object({
    path: z.string().min(1).max(500),
    oldPath: z.string().min(1).max(500),
    newLine: z.number().int().positive().nullable(),
    oldLine: z.number().int().positive().nullable(),
    /** First line of a multi-line selection (GitLab `line_range.start`); absent = a single line. Read-only. */
    rangeStart: z
      .object({
        newLine: z.number().int().positive().nullable(),
        oldLine: z.number().int().positive().nullable(),
      })
      .nullable()
      .optional(),
    /**
     * The diff version (head commit) this position is on. GitLab moves a thread's position forward on each push
     * while its line still exists, so a thread still on an older head is outdated. Read-only.
     */
    headSha: z
      .string()
      .regex(/^[0-9a-f]{7,64}$/i)
      .nullable()
      .optional(),
  })
  .refine((p) => p.newLine !== null || p.oldLine !== null, 'position needs a line');
export type ReviewPosition = z.infer<typeof ReviewPositionSchema>;

export const ReviewDiscussionSchema = z.object({
  id: z.string(),
  resolvable: z.boolean(),
  resolved: z.boolean(),
  notes: z.array(DiscussionNoteSchema),
  /** null = a general MR comment (not on a line). */
  position: ReviewPositionSchema.nullable(),
});
export type ReviewDiscussion = z.infer<typeof ReviewDiscussionSchema>;

export const ReviewFilesSchema = z.object({
  files: z.array(DiffFileSchema),
  /** More files exist than were returned. */
  truncated: z.boolean(),
});

/**
 * What the reviewer may do about approving this MR, decided by the server (never by the browser):
 *  - `canApprove`: GitLab identity known, not my own MR, open, not yet approved by me (per the cache).
 *  - `canRevoke`:  approved by me, open, and the repo's approval mode can take an approval back
 *                  (`note_keyword` cannot: a posted note stays).
 * GitLab has the final word at write time; a refusal comes back as an error, never as a fake success.
 */
export const ReviewApprovalSchema = z.object({
  mode: ApprovalModeSchema,
  approvedByMe: z.boolean(),
  canApprove: z.boolean(),
  canRevoke: z.boolean(),
  /** Plain-language reason approving is off (null when it is on). */
  reason: z.string().nullable(),
});
export type ReviewApproval = z.infer<typeof ReviewApprovalSchema>;

export const MrApproveRequestSchema = z.object({ approved: z.boolean() }).strict();
export type MrApproveRequest = z.infer<typeof MrApproveRequestSchema>;

export const MrApproveResultSchema = z.object({
  dryRun: z.boolean(),
  auditId: z.number().int().positive(),
  approved: z.boolean(),
  mode: ApprovalModeSchema,
});
export type MrApproveResult = z.infer<typeof MrApproveResultSchema>;

/**
 * Which diff a review shows. `own` = a stacked branch's own changes, from its nearest parent's head; `full` = against
 * the MR target / compare base. `parent` = the stack parent found (null: not stacked, or the lookup failed), so the
 * toggle only shows when there is something to switch to.
 */
/** `GET /api/review/:repo/mr/:iid/file`: one file's whole text on both sides of the MR diff. */
export const MrFileQuerySchema = z.object({
  path: z.string().min(1),
  /** The path before a rename (old side). */
  oldPath: z.string().min(1).optional(),
});
export type MrFileQuery = z.infer<typeof MrFileQuerySchema>;

export const MrFileTextsSchema = z.object({
  path: z.string(),
  /** null = the file is not on that side (added / deleted), or `tooLarge`. */
  oldText: z.string().nullable(),
  newText: z.string().nullable(),
  /** A side is over `DIFF_TEXT_MAX`: the texts are left out. */
  tooLarge: z.boolean(),
});
export type MrFileTexts = z.infer<typeof MrFileTextsSchema>;

/** `GET /api/review/:repo/compare/file`: the same, between two refs (a branch compare in the code viewer). */
export const CompareFileQuerySchema = MrFileQuerySchema.extend({
  from: z.string().min(1),
  to: z.string().min(1),
});
export type CompareFileQuery = z.infer<typeof CompareFileQuerySchema>;

/**
 * `GET /api/review/:repo/mr/:iid/resolve` (and `compare/resolve` with `from`/`to`): where a clicked class or import
 * in the code viewer is defined, at the head side. `symbol` = an identifier; `import` = an import string.
 */
export const ResolveSymbolQuerySchema = z
  .object({
    file: z.string().min(1),
    symbol: z
      .string()
      .regex(/^[A-Za-z_$][\w$]*$/)
      .max(200)
      .optional(),
    import: z.string().min(1).max(500).optional(),
  })
  .refine((q) => Boolean(q.symbol) !== Boolean(q.import), 'Give either symbol or import');
export type ResolveSymbolQuery = z.infer<typeof ResolveSymbolQuerySchema>;

export const CompareResolveQuerySchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
});

export const SymbolCandidateSchema = z.object({
  path: z.string(),
  /** 1-based line of the declaration in that file, when found. */
  line: z.number().int().positive().nullable(),
});
export type SymbolCandidate = z.infer<typeof SymbolCandidateSchema>;

export const ResolveSymbolResultSchema = z.object({ candidates: z.array(SymbolCandidateSchema) });
export type ResolveSymbolResult = z.infer<typeof ResolveSymbolResultSchema>;

export const ReviewScopeModeSchema = z.enum(['own', 'full']);
export type ReviewScopeMode = z.infer<typeof ReviewScopeModeSchema>;

export const ReviewScopeSchema = z.object({
  mode: ReviewScopeModeSchema,
  /** The full diff's base: the MR target branch, or the compare's `from`. */
  base: z.string(),
  parent: z.string().nullable(),
});
export type ReviewScope = z.infer<typeof ReviewScopeSchema>;

export const ReviewScopeQuerySchema = z.object({ scope: ReviewScopeModeSchema.optional() });

export const MrReviewSchema = z.object({
  generatedAt: EpochMsSchema,
  /** From the local cache (same shape as the inbox row). */
  mr: InboxMrSchema,
  /** null = GitLab did not report diff refs: comments on lines cannot be posted. */
  diffRefs: DiffRefsSchema.nullable(),
  files: z.array(DiffFileSchema),
  truncated: z.boolean(),
  discussions: z.array(ReviewDiscussionSchema),
  approval: ReviewApprovalSchema,
  /** Plain-language reason a part could not be read live (never secret). */
  errors: z.array(z.string()),
  /** Absent = full diff (external projects). */
  scope: ReviewScopeSchema.optional(),
});
export type MrReview = z.infer<typeof MrReviewSchema>;

export const CommitSummarySchema = z.object({
  id: z.string(),
  shortId: z.string(),
  title: z.string(),
  /** Full commit message, where the source gives one. */
  message: z.string().optional(),
  author: z.string().nullable(),
  createdAt: EpochMsSchema.nullable(),
  /** Authored date, where the source gives one (kept by a rebase or restack, unlike `createdAt`). */
  authoredAt: EpochMsSchema.nullable().optional(),
});
export type CommitSummary = z.infer<typeof CommitSummarySchema>;

export const CompareQuerySchema = z.object({
  from: BranchNameSchema,
  to: BranchNameSchema,
  scope: ReviewScopeModeSchema.optional(),
});
export type CompareQuery = z.infer<typeof CompareQuerySchema>;

export const CompareReviewSchema = z.object({
  generatedAt: EpochMsSchema,
  /** A configured repo, or `~<projectId>` (Reviews: "what changed since you looked"). */
  repoId: ReviewRepoIdSchema,
  repoName: z.string(),
  from: z.string(),
  to: z.string(),
  /** Newest first, at most `COMMITS_SHOWN`. */
  commits: z.array(CommitSummarySchema),
  commitCount: z.number().int().nonnegative(),
  files: z.array(DiffFileSchema),
  truncated: z.boolean(),
  /** GitLab web URL of the compare page, when the host is known. */
  webUrl: z.string().nullable(),
  /** Absent = full diff (Reviews' SHA compares). */
  scope: ReviewScopeSchema.optional(),
});
export type CompareReview = z.infer<typeof CompareReviewSchema>;

export const BranchQuerySchema = z.object({ search: z.string().max(100).optional() });

export const BranchSchema = z.object({
  name: z.string(),
  default: z.boolean(),
  protected: z.boolean(),
  merged: z.boolean(),
  committedAt: EpochMsSchema.nullable(),
  /** Head commit SHA (branch poll); absent in older payloads. */
  sha: z.string().nullable().optional(),
  /** Head commit author (Branches page: whose branch it is). Absent in older payloads. */
  authorEmail: z.string().nullable().optional(),
  authorName: z.string().nullable().optional(),
});
export type Branch = z.infer<typeof BranchSchema>;

export const BranchListSchema = z.object({
  branches: z.array(BranchSchema),
  truncated: z.boolean(),
});
export type BranchList = z.infer<typeof BranchListSchema>;

export const ReviewCommentRequestSchema = z.object({
  position: ReviewPositionSchema,
  /**
   * The head commit of the diff the reviewer read. When the MR moved on since, line numbers may point elsewhere, so
   * the server refuses (409 `diff_changed`) rather than comment on the wrong line. Absent = not checked.
   */
  headSha: z
    .string()
    .regex(/^[0-9a-f]{7,64}$/i)
    .optional(),
  body: z
    .string()
    .max(REPLY_BODY_MAX, `comment is longer than ${REPLY_BODY_MAX} characters`)
    .refine((s) => s.trim().length > 0, 'comment is empty'),
});
export type ReviewCommentRequest = z.infer<typeof ReviewCommentRequestSchema>;

export const ReviewCommentResultSchema = z.object({
  dryRun: z.boolean(),
  auditId: z.number().int().positive(),
  /** The created thread; null in dry-run (or when GitLab's answer was unreadable). */
  discussion: ReviewDiscussionSchema.nullable(),
});
export type ReviewCommentResult = z.infer<typeof ReviewCommentResultSchema>;

// ───────────────────────────── MR history (drawer) ─────────────────────────────

const HistoryShaSchema = z.string().regex(/^[0-9a-f]{7,64}$/i);

/** `GET /api/mrs/:repo/:iid/history`: read lazily when the commits view opens. */
export const MrHistorySchema = z.object({
  /** Newest first. */
  commits: z.array(CommitSummarySchema),
  truncated: z.boolean(),
  /** Oldest first. Empty when GitLab could not list them. */
  versions: z.array(MrVersionSchema),
});
export type MrHistory = z.infer<typeof MrHistorySchema>;

/** `GET …/commits/:sha/diff` and `GET …/compare`: changed files with their diff text. */
export const MrDiffSliceSchema = z.object({
  files: z.array(DiffFileSchema),
  truncated: z.boolean(),
});
export type MrDiffSlice = z.infer<typeof MrDiffSliceSchema>;

export const MrCompareQuerySchema = z.object({
  diffId: z.coerce.number().int().positive(),
  startSha: HistoryShaSchema,
  /** Only this file (thread "Compare changes"). */
  path: z.string().min(1).max(500).optional(),
});
export type MrCompareQuery = z.infer<typeof MrCompareQuerySchema>;
