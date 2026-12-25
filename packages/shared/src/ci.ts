import { z } from 'zod';

/**
 * GitLab CI/CD as Relay shows it. Relay adds no CI of its own: it reads the pipelines each project already defines
 * (its `.gitlab-ci.yml` on the GitLab side) and runs them, plays their manual jobs, retries and cancels.
 * Shapes follow GitLab's documented REST v4 API.
 */

/** Pipeline and job statuses GitLab documents. Unknown values from a newer GitLab are kept as they come. */
export const CI_STATUSES = [
  'created',
  'waiting_for_resource',
  'preparing',
  'pending',
  'running',
  'success',
  'failed',
  'canceling',
  'canceled',
  'skipped',
  'manual',
  'scheduled',
] as const;
export type CiKnownStatus = (typeof CI_STATUSES)[number];
export const CiStatusSchema = z.string().min(1).max(40);
export type CiStatus = z.infer<typeof CiStatusSchema>;

/** Still moving: worth watching. */
export const CI_ACTIVE: ReadonlySet<string> = new Set([
  'created',
  'waiting_for_resource',
  'preparing',
  'pending',
  'running',
  'canceling',
]);
export const ciIsActive = (status: string): boolean => CI_ACTIVE.has(status);

export const CiPipelineSchema = z.object({
  id: z.number().int().positive(),
  iid: z.number().int().positive().nullable(),
  ref: z.string(),
  sha: z.string(),
  tag: z.boolean(),
  status: CiStatusSchema,
  source: z.string().nullable(),
  createdAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
  duration: z.number().nullable(),
  webUrl: z.string().nullable(),
  user: z.string().nullable(),
});
export type CiPipeline = z.infer<typeof CiPipelineSchema>;

export const CiJobSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  stage: z.string(),
  status: CiStatusSchema,
  allowFailure: z.boolean(),
  /** A trigger job (`trigger:`) that starts a downstream pipeline. It has no log and cannot be played from here. */
  bridge: z.boolean(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  duration: z.number().nullable(),
  webUrl: z.string().nullable(),
  user: z.string().nullable(),
});
export type CiJob = z.infer<typeof CiJobSchema>;

export const CiStageSchema = z.object({ name: z.string(), jobs: z.array(CiJobSchema) });
export type CiStage = z.infer<typeof CiStageSchema>;

export const CiPipelineDetailSchema = z.object({
  pipeline: CiPipelineSchema,
  /** In the order the pipeline runs them (first job's position per stage). */
  stages: z.array(CiStageSchema),
});
export type CiPipelineDetail = z.infer<typeof CiPipelineDetailSchema>;

/**
 * How long things usually take on this ref: the median duration of each job name, and of the whole pipeline, over the
 * last few successful pipelines. Drives the progress the Pipelines visual shows; empty when nothing succeeded yet.
 */
export const CiEstimatesSchema = z.object({
  ref: z.string(),
  /** Seconds, per job name. */
  jobs: z.record(z.string(), z.number().nonnegative()),
  pipeline: z.number().nonnegative().nullable(),
  /** How many past pipelines were read. */
  samples: z.number().int().nonnegative(),
});
export type CiEstimates = z.infer<typeof CiEstimatesSchema>;

export const CiPipelineListSchema = z.object({ items: z.array(CiPipelineSchema) });
export type CiPipelineList = z.infer<typeof CiPipelineListSchema>;

export const CiRefsSchema = z.object({
  branches: z.array(z.string()),
  tags: z.array(z.string()),
  defaultBranch: z.string().nullable(),
});
export type CiRefs = z.infer<typeof CiRefsSchema>;

const VAR_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,254}$/;
export const CiVariableSchema = z.object({
  key: z.string().regex(VAR_KEY_RE, 'letters, digits and _ only'),
  value: z.string().max(10_000),
});
export type CiVariable = z.infer<typeof CiVariableSchema>;

export const CiRunPipelineRequestSchema = z.object({
  ref: z.string().min(1).max(255),
  variables: z.array(CiVariableSchema).max(50).default([]),
});
export type CiRunPipelineRequest = z.infer<typeof CiRunPipelineRequestSchema>;

export const CiPlayJobRequestSchema = z.object({
  variables: z.array(CiVariableSchema).max(50).default([]),
});
export type CiPlayJobRequest = z.infer<typeof CiPlayJobRequestSchema>;

/** The answer to every CI write. In dry-run nothing was sent: `pipeline` / `job` are null. */
export const CiWriteResultSchema = z.object({
  dryRun: z.boolean(),
  auditId: z.number().int().positive(),
  pipeline: CiPipelineSchema.nullable(),
  job: CiJobSchema.nullable(),
});
export type CiWriteResult = z.infer<typeof CiWriteResultSchema>;

/** A slice of a job's log, from `offset` (characters) on. `complete` once the job is over and nothing more comes. */
export const CiTraceSchema = z.object({
  text: z.string(),
  offset: z.number().int().nonnegative(),
  size: z.number().int().nonnegative(),
  complete: z.boolean(),
  /** The log is over GitLab's or Relay's size limit: open it in GitLab instead. */
  tooLarge: z.boolean(),
});
export type CiTrace = z.infer<typeof CiTraceSchema>;

/**
 * Jobs that deploy. Matched by name when the repo has not listed its own (Promote settings): the names the shared
 * company CI template uses (`staging`, `pre-production`, `production`, `playground`) plus common variants.
 */
export const DEFAULT_DEPLOY_JOB_RE =
  /^(deploy\b.*|staging|stag|pre-?prod(uction)?|production|prod|playground|uat)$/i;
/** Jobs that play only after a hold, never on a plain click. */
export const DEFAULT_PROTECTED_JOB_RE = /^(production|prod|deploy[-_ :]?prod(uction)?)$/i;
