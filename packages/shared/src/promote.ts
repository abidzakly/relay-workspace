import { z } from 'zod';
import { CiStatusSchema } from './ci';
import { isLaneVersion, type Lane } from './releaseVersion';

/** The two promotions: work merged into develop goes to pre-prod; what pre-prod tested goes to prod. */
export const PROMOTE_LANES = ['preprod', 'prod'] as const;
export const LaneSchema = z.enum(PROMOTE_LANES);
export const LaneQuerySchema = z.object({ lane: LaneSchema.default('preprod') });

/**
 * Promote: moving work from the branch a team merges into (main, develop) to the branch that deploys to pre-production
 * (pre-prod), the way the team already does it by hand: a `cherry-pick/<timestamp>` branch cut from pre-prod, the merged
 * MRs cherry-picked onto it (`-x`, `-m 1` for merge commits), a version bump, and an MR into pre-prod. Per repo, every
 * part of that is a setting, detected once and kept locally.
 */

export const PROMOTE_KINDS = ['web', 'flutter', 'other'] as const;
export const PromoteKindSchema = z.enum(PROMOTE_KINDS);
export type PromoteKind = z.infer<typeof PromoteKindSchema>;

export const VERSION_FILES = ['package.json', 'pubspec.yaml'] as const;
export const VersionFileSchema = z.enum(VERSION_FILES);
export type VersionFile = z.infer<typeof VersionFileSchema>;

const BranchSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .regex(/^[^\s~^:?*[\\]+$/, 'not a valid branch name');
const JobNameSchema = z.string().trim().min(1).max(255);

export const PromoteConfigSchema = z.object({
  kind: PromoteKindSchema,
  /** Where MRs are merged first (the script's `main`). */
  sourceBranch: BranchSchema,
  /** What deploys to pre-production (`pre-prod`). null: not found yet; Promote stays off until it is set. */
  targetBranch: BranchSchema.nullable(),
  /** The file whose version is bumped on each promotion. null: no bump. */
  versionFile: VersionFileSchema.nullable(),
  /** `patch`: the next release version (no pre-release, build +1), editable before each run. `none`: no bump. */
  bump: z.enum(['patch', 'none']),
  /** `cherry-pick/` + `YYYYMMDD_HHMMSS`, as the team's script names it. */
  pickBranchPrefix: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[A-Za-z0-9._/-]+$/),
  /** A web release reads its version here (`preview`). */
  versionSourceBranch: BranchSchema.nullable(),
  /** GitLab username asked to review the promotion MR. */
  reviewer: z.string().trim().max(255).nullable(),
  /** Jobs that deploy (notified when they finish, shown on the chain). Empty: the usual names. */
  deployJobs: z.array(JobNameSchema).max(20),
  /** Jobs that play only after the hold. Empty: production. */
  protectedJobs: z.array(JobNameSchema).max(20),
  /** What deploys to production (`production`, `master`, …). null: not found yet; the prod lane stays off. */
  prodBranch: BranchSchema.nullable().default(null),
  /**
   * How pre-prod reaches prod. `merge`: a `promote/prod-<ts>` branch cut from pre-prod, the version updated, an MR into
   * prod. `pick`: chosen pre-prod MRs cherry-picked onto a branch from prod, as for pre-prod.
   */
  prodStrategy: z.enum(['merge', 'pick']).default('merge'),
});
export type PromoteConfig = z.infer<typeof PromoteConfigSchema>;

export const PromoteConfigResponseSchema = z.object({
  config: PromoteConfigSchema,
  /** false: these are detected defaults, never saved. */
  saved: z.boolean(),
});
export type PromoteConfigResponse = z.infer<typeof PromoteConfigResponseSchema>;

export const PromoteRefSchema = z.object({
  name: z.string(),
  /** The version in the version file there; null when the file or the branch is missing. */
  version: z.string().nullable(),
  exists: z.boolean(),
});
export type PromoteRef = z.infer<typeof PromoteRefSchema>;

export const PromoteDeploySchema = z.object({
  name: z.string(),
  status: CiStatusSchema,
  jobId: z.number().int().positive(),
  pipelineId: z.number().int().positive(),
  ref: z.string(),
  finishedAt: z.string().nullable(),
  protected: z.boolean(),
});
export type PromoteDeploy = z.infer<typeof PromoteDeploySchema>;

/** How Relay knows an MR is already on the target branch. */
export const ON_TARGET_REASONS = ['merged', 'trailer', 'picked', 'ancestor'] as const;
export const OnTargetReasonSchema = z.enum(ON_TARGET_REASONS);
export type OnTargetReason = z.infer<typeof OnTargetReasonSchema>;

export const PromoteCandidateSchema = z.object({
  iid: z.number().int().positive(),
  title: z.string(),
  sourceBranch: z.string(),
  /** A ticket key from the branch or title (`CRD-35608`), else the branch name: what the team calls it. */
  label: z.string(),
  author: z.string().nullable(),
  mergedAt: z.string().nullable(),
  /** The commit to cherry-pick: the merge commit, or the squash commit. null: GitLab did not say. */
  pickSha: z.string().nullable(),
  webUrl: z.string().nullable(),
  onTarget: OnTargetReasonSchema.nullable(),
});
export type PromoteCandidate = z.infer<typeof PromoteCandidateSchema>;

export const PromoteChainSchema = z.object({
  lane: LaneSchema,
  config: PromoteConfigSchema,
  saved: z.boolean(),
  source: PromoteRefSchema,
  target: PromoteRefSchema.nullable(),
  versionSource: PromoteRefSchema.nullable(),
  latestTag: z.string().nullable(),
  /** The deploy jobs of the newest tag pipeline, in pipeline order. */
  deploys: z.array(PromoteDeploySchema),
  deployPipelineId: z.number().int().positive().nullable(),
  /** MRs merged into source, newest first, each marked when it is already on target. */
  candidates: z.array(PromoteCandidateSchema),
  /** More merged MRs exist than were read. */
  truncated: z.boolean(),
  readAt: z.number().int(),
});
export type PromoteChain = z.infer<typeof PromoteChainSchema>;

/** `CRD-35608` from `Issues/CRD-35608/Raihan/FE…`; else the branch's last segment. */
export function promoteLabel(sourceBranch: string, title: string): string {
  const key =
    /\b([A-Z][A-Z0-9]{1,9}-\d{1,7})\b/.exec(sourceBranch) ??
    /\b([A-Z][A-Z0-9]{1,9}-\d{1,7})\b/.exec(title);
  if (key) return key[1]!;
  return sourceBranch;
}

/** Next patch version: `3.0.91` -> `3.0.92`, keeping a `+build` or `-pre` suffix shape. null when it is not semver-like. */
export function bumpPatch(version: string): string | null {
  const m = /^(\d+)\.(\d+)\.(\d+)(.*)$/.exec(version.trim());
  if (!m) return null;
  return `${m[1]}.${m[2]}.${Number(m[3]) + 1}${m[4] ?? ''}`;
}

/** `cherry-pick/20261128_140702` for a local time. */
export function pickBranchName(prefix: string, at: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${prefix}${at.getFullYear()}${p(at.getMonth() + 1)}${p(at.getDate())}_${p(at.getHours())}${p(at.getMinutes())}${p(at.getSeconds())}`;
}

// ───────────── the pick run: git operations on the Mac, and the run's state ─────────────

const ShaSchema = z.string().regex(/^[0-9a-f]{7,40}$/, 'not a commit sha');
const RelPathSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine((p) => !p.startsWith('/') && !p.split('/').includes('..'), 'not a relative path');

/** One git step in a pick worktree. The host runs only these, each with fixed arguments. */
export const PickOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('parents'), sha: ShaSchema }),
  z.object({ op: z.literal('pick'), sha: ShaSchema, mainline: z.boolean() }),
  z.object({ op: z.literal('conflicts') }),
  z.object({
    op: z.literal('take'),
    file: RelPathSchema,
    side: z.enum(['ours', 'theirs', 'edited']),
  }),
  z.object({ op: z.literal('continue') }),
  z.object({ op: z.literal('skip') }),
  z.object({ op: z.literal('abort') }),
  z.object({
    op: z.literal('bump'),
    file: VersionFileSchema,
    to: z.string().regex(/^[0-9A-Za-z.+-]{1,64}$/),
    message: z.string().min(1).max(200),
  }),
  z.object({ op: z.literal('push'), branch: BranchSchema }),
  z.object({ op: z.literal('show'), file: RelPathSchema }),
]);
export type PickOp = z.infer<typeof PickOpSchema>;

export interface PickOpResult {
  /** `picked`: committed; `empty`: nothing to apply (already there); `conflict`: stopped, see `conflicts`. */
  state?: 'picked' | 'empty' | 'conflict' | 'skipped' | 'aborted' | 'pushed' | 'bumped';
  conflicts?: string[];
  inProgress?: boolean;
  head?: string;
  parents?: number;
  /** `show`: the three sides of a conflicted file and what is in the working tree now. null = absent on that side. */
  base?: string | null;
  ours?: string | null;
  theirs?: string | null;
  working?: string | null;
}

export const PICK_STEP_STATES = [
  'pending',
  'running',
  'done',
  'conflict',
  'skipped',
  'empty',
  'failed',
] as const;
export type PickStepState = (typeof PICK_STEP_STATES)[number];

export interface PickStep {
  kind: 'bump' | 'pick';
  /** The MR, for a pick. */
  iid: number | null;
  label: string;
  title: string;
  sha: string | null;
  state: PickStepState;
  conflicts: string[];
  /** The commit it became on the pick branch. */
  newSha: string | null;
}

export const PICK_RUN_STATUSES = [
  'running',
  'conflict',
  'pushing',
  'done',
  'failed',
  'aborted',
] as const;
export type PickRunStatus = (typeof PICK_RUN_STATUSES)[number];

/** After the promotion MR is merged: the target branch's newest commit, which a pipeline or build must start from. */
export interface PromoteHead {
  branch: string;
  sha: string;
  title: string;
  /** The merge commit is in the branch's history (it may have moved on since: that is still the latest). */
  containsMerge: boolean;
}

/** What Relay started on the merged branch. */
export interface PromoteShip {
  kind: 'pipeline' | 'build';
  /** Pipeline id, or build job id. */
  id: string | number;
  sha: string;
  /** false: GitLab started the pipeline on another commit than the head Relay read (it moved in between). */
  onHead: boolean;
  at: number;
}

export interface PickRun {
  id: string;
  repoId: string;
  /** Absent on runs saved before lanes: pre-prod. */
  lane?: Lane;
  /** `merge`: pre-prod to prod as a whole (branch, version, MR), no picks. */
  mode: 'pick' | 'release' | 'merge';
  status: PickRunStatus;
  /** Dry-run rehearses the picks for real in a throwaway worktree, and simulates push and MR. */
  dryRun: boolean;
  branch: string;
  target: string;
  source: string;
  /** The Cockpit worktree workspace the run works in; null once removed. */
  workspaceId: string | null;
  versionFrom: string | null;
  versionTo: string | null;
  steps: PickStep[];
  mr: { iid: number; url: string | null } | null;
  /** Set once the MR is merged from Relay (or found merged). */
  merged?: { sha: string | null; at: number } | null;
  ship?: PromoteShip[];
  error: string | null;
  log: { at: number; line: string }[];
  startedAt: number;
  updatedAt: number;
}

/** A version typed for a promotion: `X.Y.Z` or `X.Y.Z+build`, never a `-alpha` pre-release. */
export const LaneVersionSchema = z
  .string()
  .trim()
  .refine(isLaneVersion, 'a release version is X.Y.Z or X.Y.Z+build, without -alpha');

export const PickStartRequestSchema = z.object({
  /** MR iids in pick order. */
  iids: z.array(z.number().int().positive()).min(1).max(40),
  /** The version to set; omitted: the suggested one. */
  version: LaneVersionSchema.optional(),
});
export type PickStartRequest = z.infer<typeof PickStartRequestSchema>;

export const PickResolveRequestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('take'),
    file: RelPathSchema,
    side: z.enum(['ours', 'theirs', 'edited']),
  }),
  z.object({ action: z.literal('continue') }),
  z.object({ action: z.literal('skip') }),
  z.object({ action: z.literal('abort') }),
  z.object({ action: z.literal('agent') }),
]);
export type PickResolveRequest = z.infer<typeof PickResolveRequestSchema>;

/** Paths a candidate changes and what that means for this pick: overlap with pre-prod, and MRs it may need. */
export interface PickPrediction {
  iid: number;
  files: string[];
  /** Files it changes that pre-prod also changed since the two branches parted. */
  overlap: string[];
  /** Earlier MRs on source, not picked, that touch the same files (newest first). */
  needs: { iid: number; label: string; files: string[] }[];
}

export const MergeStartRequestSchema = z.object({
  /** The version to set on prod; omitted: the suggested one. */
  version: LaneVersionSchema.optional(),
});

export const ShipRequestSchema = z.object({
  kind: z.enum(['pipeline', 'build']),
  /** A mobile build's flavor, after `flavor_choice_required`. */
  flavor: z.string().trim().min(1).max(64).optional(),
});
export type ShipRequest = z.infer<typeof ShipRequestSchema>;

export const ReleaseStartRequestBodySchema = z.object({
  /** The version to set on pre-prod; omitted: the suggested one. */
  version: LaneVersionSchema.optional(),
});
export type ReleaseStartRequestBody = z.infer<typeof ReleaseStartRequestBodySchema>;

export const PickPredictRequestSchema = z.object({
  iids: z.array(z.number().int().positive()).max(40),
});

/** Where a lane takes work from and to. `target` null: that branch is not named yet. */
export function laneBranches(
  cfg: Pick<PromoteConfig, 'sourceBranch' | 'targetBranch' | 'prodBranch'>,
  lane: Lane,
): { source: string | null; target: string | null } {
  return lane === 'prod'
    ? { source: cfg.targetBranch, target: cfg.prodBranch }
    : { source: cfg.sourceBranch, target: cfg.targetBranch };
}
