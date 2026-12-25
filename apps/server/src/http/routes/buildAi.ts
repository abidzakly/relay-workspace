import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  aiFixedOfState,
  BuildCarryToMrRequestSchema,
  BuildChatRequestSchema,
  BuildFixBranchRequestSchema,
  BuildVerifyFixRequestSchema,
  verifyOfState,
  type BuildFixBranchResult,
  type BuildQuickFix,
  BuildDiagnoseRequestSchema,
  BuildFixSessionRequestSchema,
  BuildQuickFixRequestSchema,
  BuildRebuildWithoutRequestSchema,
  previewItemsOfState,
  previewMrsOfState,
  type BuildFixSessionResult,
  type BuildMode,
  type Job,
} from '@relay/shared';
import type { ConfigStore } from '../../config/store';
import type { AppDb } from '../../db';
import { ActionError } from '../../services/actionError';
import { diagnosisText, type BuildDiagnoseService } from '../../services/buildDiagnose';
import type { BuildQueue, EnqueueBuildInput } from '../../services/buildQueue';
import type { CockpitSessionService } from '../../services/cockpit/sessionService';
import type { CockpitWorkflowService } from '../../services/cockpit/workflow';
import type { WorkspaceService } from '../../services/cockpit/workspaces';
import { resolvePreviewItems } from '../../services/previewPlan';
import { parseWith, wrapAction as wrap } from '../errors';
import type { AuditWriter } from '../../audit/auditLog';
import { guardedWrite } from '../../services/dryRun';
import { GitlabReleaseApi } from '../../services/gitlabRelease';
import type { HttpClient } from '../../services/httpClient';
import type { Logger } from '../../util/logger';

/** `state.patchedFiles` of a verify build. */
function patchedFilesOf(raw: unknown): { path: string; content: string; isNew: boolean }[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((f: unknown) => {
    if (typeof f !== 'object' || f === null) return [];
    const o = f as Record<string, unknown>;
    return typeof o.path === 'string' && typeof o.content === 'string'
      ? [{ path: o.path, content: o.content, isNew: o.isNew === true }]
      : [];
  });
}

const JobParamsSchema = z.object({ jobId: z.string().min(1).max(64) });
const EmptyBodySchema = z.object({}).strict();

export interface BuildAiDeps {
  builds: BuildQueue;
  diagnose: BuildDiagnoseService;
  store: ConfigStore;
  cache: AppDb;
  /** GitLab writes (the fix branch), behind the dry-run guard. */
  audit: AuditWriter;
  log: Logger;
  http: HttpClient;
  /** Absent without a Cockpit host: "Fix in Cockpit" answers 409 `no_cockpit`. */
  cockpit?: {
    workflow: CockpitWorkflowService;
    workspaces: WorkspaceService;
    sessions: CockpitSessionService;
  };
}

/**
 * Builds → "Analyze with AI" and the actions it offers. Private listener only, like the other build routes.
 *  - POST /api/builds/:jobId/diagnose        { fresh? } → BuildDiagnosis, kept on the job until `fresh`. 409 `not_failed`
 *  - POST /api/builds/:jobId/diagnose/chat   { question, history } → { answer, generatedBy }; the turns are kept too
 *  - POST /api/builds/:jobId/quickfix        { fresh? } → BuildQuickFix, kept on the job until `fresh` or discard
 *  - POST /api/builds/:jobId/quickfix/discard  the kept proposal is dropped
 *  - POST /api/builds/:jobId/retry           the same build again → { jobId }. 409 `from_release`
 *  - POST /api/builds/:jobId/rebuild-without { iids } QA preview without those MRs → { jobId }
 *  - POST /api/builds/:jobId/ai-retry        QA preview: AI resolves conflicts / applies a small fix locally, then the
 *                                            same preview builds again → { jobId }. 422 `ai_fix_too_big`
 *  - POST /api/builds/:jobId/carry-to-mr     { iid } a Cockpit session that brings the preview's AI fix to the MR
 *  - POST /api/builds/:jobId/fix-session     { mrIid? } a Cockpit agent session on the MR's branch, or on a new fix
 *                                            branch from the base in its own worktree → { workspaceId, sessionId, branch }
 */
export function registerBuildAiRoutes(app: FastifyInstance, deps: BuildAiDeps): void {
  const { builds, diagnose, store, cache } = deps;

  const failed = (jobId: string): Job => diagnose.failedJob(jobId);

  /** The failed job's own build, again. A release's build step is resumed from Release, not here. */
  const enqueueLike = async (
    job: Job,
    keepIids?: (iid: number) => boolean,
    aiAssist?: EnqueueBuildInput['aiAssist'],
  ) => {
    if (job.parentJobId) {
      throw new ActionError(409, 'from_release', 'Resume the release in Release instead');
    }
    // Plain branches stay: only MRs can be left out.
    const preview = previewItemsOfState(job.state);
    const kept = preview.filter((m) => m.iid === null || (keepIids?.(m.iid) ?? true));
    if (preview.length > 0 && kept.length === 0) {
      throw new ActionError(
        422,
        'nothing_left',
        'At least one MR or branch must stay in the preview',
      );
    }
    const buildMode = job.state.buildMode === 'prod' ? 'prod' : ('staging' as BuildMode);
    const requested =
      typeof job.state.requestedFlavor === 'string' ? job.state.requestedFlavor : null;
    const ref = typeof job.state.ref === 'string' ? job.state.ref : undefined;
    const next = await builds.enqueue({
      repoId: job.repoId,
      mode: job.mode,
      ...(job.mode === 'custom' ? { buildMode } : {}),
      flavor: requested,
      ...(preview.length > 0
        ? {
            integration: resolvePreviewItems(
              cache,
              store,
              job.repoId,
              kept.map((m) =>
                m.iid === null ? { kind: 'branch', name: m.branch } : { kind: 'mr', iid: m.iid },
              ),
            ),
          }
        : {}),
      ...(ref ? { ref } : {}),
      ...(aiAssist ? { aiAssist } : {}),
    });
    return { jobId: next.id };
  };

  app.post('/api/builds/:jobId/diagnose', async (req) => {
    const { jobId } = parseWith(JobParamsSchema, req.params);
    const body = parseWith(BuildDiagnoseRequestSchema, req.body ?? {});
    return wrap(async () => diagnose.diagnose(jobId, { fresh: body.fresh === true }));
  });

  app.post('/api/builds/:jobId/diagnose/chat', async (req) => {
    const { jobId } = parseWith(JobParamsSchema, req.params);
    const body = parseWith(BuildChatRequestSchema, req.body);
    return wrap(async () => {
      // Cached from the panel's first answer: the chat continues the same diagnosis.
      const first = await diagnose.diagnose(jobId);
      return diagnose.chat(jobId, body.question, body.history, diagnosisText(first));
    });
  });

  app.post('/api/builds/:jobId/retry', async (req) => {
    const { jobId } = parseWith(JobParamsSchema, req.params);
    parseWith(EmptyBodySchema, req.body ?? {});
    return wrap(async () => enqueueLike(failed(jobId)));
  });

  app.post('/api/builds/:jobId/rebuild-without', async (req) => {
    const { jobId } = parseWith(JobParamsSchema, req.params);
    const { iids } = parseWith(BuildRebuildWithoutRequestSchema, req.body);
    return wrap(async () => {
      const job = failed(jobId);
      if (previewItemsOfState(job.state).length === 0) {
        throw new ActionError(422, 'not_preview', 'Only a QA preview can leave MRs out');
      }
      const drop = new Set(iids);
      return enqueueLike(job, (iid) => !drop.has(iid));
    });
  });

  app.post('/api/builds/:jobId/ai-retry', async (req) => {
    const { jobId } = parseWith(JobParamsSchema, req.params);
    parseWith(EmptyBodySchema, req.body ?? {});
    return wrap(async () => {
      const job = failed(jobId);
      if (previewItemsOfState(job.state).length === 0) {
        throw new ActionError(422, 'not_preview', 'Fix with AI & retry is for QA previews');
      }
      if ((job.error ?? '').startsWith('integration_conflict')) {
        return enqueueLike(job, undefined, { conflicts: true, edits: [], fromJobId: job.id });
      }
      const known = await diagnose.diagnose(jobId).catch(() => null);
      const fix = await diagnose.fixEdits(jobId, known);
      if (fix.size === 'large') {
        throw new ActionError(
          422,
          'ai_fix_too_big',
          'This needs more than a small fix. Use "Fix in Cockpit" so an agent can work on it.',
        );
      }
      return enqueueLike(job, undefined, { conflicts: true, edits: fix.edits, fromJobId: job.id });
    });
  });

  app.post('/api/builds/:jobId/carry-to-mr', async (req) => {
    const { jobId } = parseWith(JobParamsSchema, req.params);
    const { iid } = parseWith(BuildCarryToMrRequestSchema, req.body);
    return wrap(async (): Promise<BuildFixSessionResult> => {
      const cockpit = deps.cockpit;
      if (!cockpit) {
        throw new ActionError(409, 'no_cockpit', 'The Cockpit is not set up on this server');
      }
      const job = builds.job(jobId);
      if (!job) throw new ActionError(404, 'job_not_found', 'Unknown build');
      const repo = store.getRepo(job.repoId);
      if (!repo) throw new ActionError(404, 'repo_not_found', 'Unknown repo');
      const preview = previewMrsOfState(job.state);
      const fixed = (aiFixedOfState(job.state)?.files ?? []).filter((f) => f.iid === iid);
      const at = preview.findIndex((m) => m.iid === iid);
      const mr = preview[at] ?? diagnose.openMr(job.repoId, iid);
      if (!mr || !mr.branch || fixed.length === 0) {
        throw new ActionError(404, 'nothing_to_carry', `The preview has no AI fix for !${iid}`);
      }
      const before = preview.slice(0, Math.max(0, at));
      const brief = [
        `In a Relay QA preview, merging this MR's branch (!${mr.iid}) into ${repo.baseBranch}` +
          (before.length > 0
            ? ` after ${before.map((m) => `!${m.iid} (${m.branch})`).join(', ')}`
            : '') +
          ' conflicted. Relay resolved it with AI in the preview only:',
        ...fixed.map((f) => `- ${f.path}: ${f.note || 'resolved'}`),
        `Make this branch merge cleanly: merge origin/${repo.baseBranch} into it and resolve the conflicts the same way, keeping the intent of both sides.`,
        before.length > 0
          ? 'If the base merges cleanly, the clash is with the MRs before it: do not merge their branches. Tell me which lines clash and propose how to resolve it.'
          : '',
        'Commit; do not push.',
      ]
        .filter(Boolean)
        .join('\n');
      const r = await cockpit.workflow.branchRevise({
        repoId: job.repoId,
        branch: mr.branch,
        extraPrompt: brief,
      });
      cockpit.sessions.linkMr(r.sessionId, {
        repoId: job.repoId,
        iid: mr.iid,
        title: (mr.title || mr.branch).slice(0, 300),
      });
      return r;
    });
  });

  /** A failed standalone build of the base (or a ref): the only kind a quick fix applies to. */
  const quickFixable = (jobId: string): Job => {
    const job = failed(jobId);
    if (previewItemsOfState(job.state).length > 0) {
      throw new ActionError(
        422,
        'not_for_preview',
        'A QA preview is fixed with "Fix with AI & retry"',
      );
    }
    if (job.parentJobId) {
      throw new ActionError(409, 'from_release', 'Resume the release in Release instead');
    }
    return job;
  };

  app.post('/api/builds/:jobId/quickfix', async (req) => {
    const { jobId } = parseWith(JobParamsSchema, req.params);
    const body = parseWith(BuildQuickFixRequestSchema, req.body ?? {});
    return wrap(async (): Promise<BuildQuickFix> => {
      quickFixable(jobId);
      return diagnose.quickFix(jobId, { fresh: body.fresh === true });
    });
  });

  app.post('/api/builds/:jobId/quickfix/discard', async (req) => {
    const { jobId } = parseWith(JobParamsSchema, req.params);
    parseWith(EmptyBodySchema, req.body ?? {});
    return wrap(async () => {
      diagnose.discardQuickFix(jobId);
      return { ok: true };
    });
  });

  app.post('/api/builds/:jobId/quickfix/verify', async (req) => {
    const { jobId } = parseWith(JobParamsSchema, req.params);
    const { edits } = parseWith(BuildVerifyFixRequestSchema, req.body);
    return wrap(async () => {
      const job = quickFixable(jobId);
      const buildMode = job.state.buildMode === 'prod' ? 'prod' : ('staging' as BuildMode);
      const requested =
        typeof job.state.requestedFlavor === 'string' ? job.state.requestedFlavor : null;
      const ref = typeof job.state.ref === 'string' ? job.state.ref : undefined;
      const next = await builds.enqueue({
        repoId: job.repoId,
        mode: job.mode,
        ...(job.mode === 'custom' ? { buildMode } : {}),
        flavor: requested,
        ...(ref ? { ref } : {}),
        verifyPatch: { edits, fromJobId: job.id },
      });
      return { jobId: next.id };
    });
  });

  app.post('/api/builds/:jobId/quickfix/branch', async (req) => {
    const { jobId } = parseWith(JobParamsSchema, req.params);
    const { message } = parseWith(BuildFixBranchRequestSchema, req.body);
    return wrap(async (): Promise<BuildFixBranchResult> => {
      const job = builds.job(jobId);
      if (!job) throw new ActionError(404, 'job_not_found', 'Unknown build');
      const from = verifyOfState(job.state);
      const files = patchedFilesOf(job.state.patchedFiles);
      const startSha = typeof job.state.verifyBaseSha === 'string' ? job.state.verifyBaseSha : null;
      if (job.status !== 'succeeded' || !from || !startSha || files.length === 0) {
        throw new ActionError(409, 'not_verified', 'Only a fix whose build passed can be pushed');
      }
      const repo = store.getRepo(job.repoId);
      if (!repo) throw new ActionError(404, 'repo_not_found', 'Unknown repo');
      const host = store.getGlobal().gitlab.host;
      if (!host) throw new ActionError(409, 'gitlab_not_configured', 'Set the GitLab host first');
      const short = from
        .replace(/[^a-zA-Z0-9]/g, '')
        .slice(-8)
        .toLowerCase();
      const branch = `fix/build-${repo.id}-${short}`;
      const out = await guardedWrite(
        { dryRun: store, audit: deps.audit, log: deps.log },
        {
          actor: 'user',
          action: 'build.fix.branch',
          targetType: 'branch',
          targetId: `${repo.id}:${branch}`,
          // Reached only from the user's click on "Create MR" after the verify build passed.
          confirmed: true,
          before: { branch: null },
          after: { branch, startSha, files: files.map((f) => f.path), verifiedBy: job.id },
          reversible: false,
          simulated: { sha: null },
          run: () =>
            new GitlabReleaseApi(
              host,
              repo.gitlab.token,
              repo.gitlab.projectId,
              deps.http,
            ).createBranchCommit({ branch, startSha, message, files }),
        },
      );
      return { branch, dryRun: out.dryRun };
    });
  });

  app.post('/api/builds/:jobId/fix-session', async (req) => {
    const { jobId } = parseWith(JobParamsSchema, req.params);
    const body = parseWith(BuildFixSessionRequestSchema, req.body ?? {});
    return wrap(async (): Promise<BuildFixSessionResult> => {
      const cockpit = deps.cockpit;
      if (!cockpit) {
        throw new ActionError(409, 'no_cockpit', 'The Cockpit is not set up on this server');
      }
      const job = failed(jobId);
      const repo = store.getRepo(job.repoId);
      if (!repo) throw new ActionError(404, 'repo_not_found', 'Unknown repo');
      const known = await diagnose.diagnose(jobId).catch(() => null);
      const brief = await diagnose.agentBrief(jobId, known ? diagnosisText(known) : null);

      if (body.mrIid !== undefined) {
        const mr =
          previewMrsOfState(job.state).find((m) => m.iid === body.mrIid) ??
          diagnose.openMr(job.repoId, body.mrIid);
        if (!mr || !mr.branch) {
          throw new ActionError(404, 'mr_not_found', `!${body.mrIid} is not an open MR`);
        }
        const r = await cockpit.workflow.branchRevise({
          repoId: job.repoId,
          branch: mr.branch,
          extraPrompt: `${brief}\n\nThe change belongs on this MR's branch (!${mr.iid}).`,
        });
        cockpit.sessions.linkMr(r.sessionId, {
          repoId: job.repoId,
          iid: mr.iid,
          title: (mr.title || mr.branch).slice(0, 300),
        });
        return r;
      }

      const home = cockpit.workspaces.forRepo(job.repoId);
      if (!home) {
        throw new ActionError(
          409,
          'no_workspace',
          'No Cockpit workspace is linked to this repository. Add one in Settings → Workspaces.',
        );
      }
      const short = job.id
        .replace(/[^a-zA-Z0-9]/g, '')
        .slice(-8)
        .toLowerCase();
      const branch = `fix/build-${repo.id}-${short}`;
      // Its own worktree: the repo workspace and any agent in it stay as they are. Twice = the same branch again.
      await cockpit.workspaces.addWorktree(home, branch, repo.baseBranch, 'reuse');
      return cockpit.workflow.branchRevise({ repoId: job.repoId, branch, extraPrompt: brief });
    });
  });
}
