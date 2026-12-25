import {
  ciIsActive,
  DEFAULT_DEPLOY_JOB_RE,
  type CiEstimates,
  type CiJob,
  type CiPipeline,
  type CiPipelineDetail,
  type CiRefs,
  type CiTrace,
  type CiVariable,
  type CiWriteResult,
  type RepoConfig,
} from '@relay/shared';
import type { AuditWriter } from '../audit/auditLog';
import type { ConfigStore } from '../config/store';
import type { EventBus } from '../sync/eventBus';
import type { Logger } from '../util/logger';
import { ActionError } from './actionError';
import { guardedWrite } from './dryRun';
import { GitlabApiError } from './gitlabService';
import { groupStages, GitlabPipelinesApi } from './gitlabPipelines';
import type { Notifier } from './notifier';
import type { HttpClient } from './httpClient';

export class CiActionError extends ActionError {
  constructor(status: number, code: string, message?: string, details?: unknown) {
    super(status, code, message, details);
    this.name = 'CiActionError';
  }
}

function mapCiError(e: unknown): never {
  if (e instanceof GitlabApiError) {
    const status =
      e.kind === 'not_found'
        ? 404
        : e.kind === 'forbidden' || e.kind === 'auth'
          ? 403
          : e.kind === 'rate_limited'
            ? 429
            : e.kind === 'bad_request'
              ? 422
              : 502;
    throw new CiActionError(status, `gitlab_${e.kind}`, e.message);
  }
  throw e;
}

/** Per repo: which jobs deploy (notified when they finish). Promote settings may name them; else the default names. */
export type DeployJobMatcher = (repoId: string, jobName: string) => boolean;

export interface CiServiceDeps {
  config: ConfigStore;
  audit: AuditWriter;
  http: HttpClient;
  log: Logger;
  bus?: EventBus;
  notifier?: Notifier;
  isDeployJob?: DeployJobMatcher;
  now?: () => number;
  /** Poll cadence while something watched still moves. */
  pollMs?: number;
}

interface Watched {
  repoId: string;
  pipelineId: number;
  status: string;
  jobs: Map<number, string>;
  /** Watched until then even when it is not moving (a page has it open). */
  until: number;
  ref: string;
}

const WATCH_MS = 2 * 60_000;
/** A pipeline Relay started (or a job it played) stays watched this long, page open or not. */
const TRIGGERED_WATCH_MS = 90 * 60_000;
const MAX_WATCHED = 30;
/** Characters of log sent per read: the rest follows on the next poll. */
const TRACE_CHUNK = 256 * 1024;

/**
 * Pipelines page: reads, the writes behind its buttons (each one the user's explicit click: `confirmed` is set here),
 * and a small watcher that re-reads moving pipelines, tells the page through `ci.pipeline.changed`, and notifies when a
 * deploy job finishes. Webhook pipeline deliveries wake the watcher early; polling covers GitLabs that cannot reach
 * this machine.
 */
const ESTIMATE_TTL_MS = 10 * 60_000;
const ESTIMATE_SAMPLES = 5;

function median(xs: readonly number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export class CiService {
  private readonly watched = new Map<string, Watched>();
  private readonly estimateCache = new Map<string, { at: number; value: CiEstimates }>();
  private timer: NodeJS.Timeout | undefined;
  private polling = false;
  private closed = false;
  private readonly unwatch: (() => void) | undefined;
  private readonly now: () => number;

  constructor(private readonly d: CiServiceDeps) {
    this.now = d.now ?? Date.now;
    this.unwatch = d.bus?.on('webhook.received', (e) => {
      if (e.kind !== 'pipeline') return;
      if ([...this.watched.values()].some((w) => w.repoId === e.repoId)) this.schedule(250);
    });
  }

  close(): void {
    this.closed = true;
    this.unwatch?.();
    if (this.timer) clearTimeout(this.timer);
  }

  // ───────────── context ─────────────

  private repo(repoId: string): RepoConfig {
    const repo = this.d.config.getRepo(repoId);
    if (!repo) throw new CiActionError(404, 'repo_not_found', 'Unknown repo');
    if (!repo.gitlab.token || !repo.gitlab.projectId) {
      throw new CiActionError(
        409,
        'gitlab_not_configured',
        'This repo has no GitLab project or token',
      );
    }
    return repo;
  }

  private api(repoId: string): GitlabPipelinesApi {
    const repo = this.repo(repoId);
    const host = this.d.config.getGlobal().gitlab.host;
    if (!host)
      throw new CiActionError(409, 'gitlab_not_configured', 'GitLab host is not configured');
    return new GitlabPipelinesApi(host, repo.gitlab.token, repo.gitlab.projectId, this.d.http);
  }

  private isDeploy(repoId: string, name: string): boolean {
    return this.d.isDeployJob ? this.d.isDeployJob(repoId, name) : DEFAULT_DEPLOY_JOB_RE.test(name);
  }

  // ───────────── reads ─────────────

  async listPipelines(repoId: string, q: { ref?: string; scope?: string }): Promise<CiPipeline[]> {
    return this.api(repoId).listPipelines(q).catch(mapCiError);
  }

  async refs(repoId: string, search?: string): Promise<CiRefs> {
    const api = this.api(repoId);
    const [branches, tags, defaultBranch] = await Promise.all([
      api.listBranchNames(search),
      api.listTagNames(search),
      api.defaultBranch().catch(() => null),
    ]).catch(mapCiError);
    return { branches, tags, defaultBranch };
  }

  /** Reading a pipeline also watches it for a while, so the open page gets `ci.pipeline.changed` as it moves. */
  async pipeline(repoId: string, id: number): Promise<CiPipelineDetail> {
    const api = this.api(repoId);
    const [pipeline, jobs] = await Promise.all([api.getPipeline(id), api.listJobs(id)]).catch(
      mapCiError,
    );
    this.watch(repoId, pipeline, jobs, WATCH_MS);
    return { pipeline, stages: groupStages(jobs) };
  }

  /** Median durations on the pipeline's ref, from the last few successful pipelines. Cached per ref for ten minutes. */
  async estimates(repoId: string, id: number): Promise<CiEstimates> {
    const api = this.api(repoId);
    const pipeline = await api.getPipeline(id).catch(mapCiError);
    const key = `${repoId}:${pipeline.ref}`;
    const hit = this.estimateCache.get(key);
    if (hit && this.now() - hit.at < ESTIMATE_TTL_MS) return hit.value;
    const past = (
      await api
        .listPipelines({ ref: pipeline.ref, status: 'success', perPage: ESTIMATE_SAMPLES + 1 })
        .catch(mapCiError)
    )
      .filter((p) => p.id !== id)
      .slice(0, ESTIMATE_SAMPLES);
    const lists = await Promise.all(past.map((p) => api.listJobs(p.id).catch(() => [])));
    const byName = new Map<string, number[]>();
    for (const jobs of lists) {
      for (const j of jobs) {
        if (j.status !== 'success' || j.duration === null) continue;
        byName.set(j.name, [...(byName.get(j.name) ?? []), j.duration]);
      }
    }
    const jobs: Record<string, number> = {};
    for (const [name, ds] of byName) jobs[name] = median(ds) ?? 0;
    const value: CiEstimates = {
      ref: pipeline.ref,
      jobs,
      pipeline: median(past.map((p) => p.duration).filter((d): d is number => d !== null)),
      samples: past.length,
    };
    this.estimateCache.set(key, { at: this.now(), value });
    return value;
  }

  async trace(repoId: string, jobId: number, offset: number): Promise<CiTrace> {
    const api = this.api(repoId);
    let job: CiJob;
    try {
      job = await api.getJob(jobId);
    } catch (e) {
      mapCiError(e);
    }
    let text: string;
    try {
      text = await api.jobTrace(jobId);
    } catch (e) {
      if (e instanceof GitlabApiError && e.kind === 'network' && e.networkKind === 'too_large') {
        return { text: '', offset, size: offset, complete: true, tooLarge: true };
      }
      mapCiError(e);
    }
    const start = Math.min(Math.max(offset, 0), text.length);
    const slice = text.slice(start, start + TRACE_CHUNK);
    const size = start + slice.length;
    return {
      text: slice,
      offset: start,
      size,
      complete: !ciIsActive(job.status) && size >= text.length,
      tooLarge: false,
    };
  }

  // ───────────── writes ─────────────

  private async write<T>(
    repoId: string,
    action: string,
    targetId: string,
    after: unknown,
    run: () => Promise<T>,
  ): Promise<{ dryRun: boolean; auditId: number; result: T | undefined }> {
    const out = await guardedWrite(
      { dryRun: this.d.config, audit: this.d.audit, log: this.d.log },
      {
        actor: 'user',
        action,
        targetType: 'ci',
        targetId: `${repoId}:${targetId}`,
        confirmed: true,
        after,
        run: () => run().catch(mapCiError),
      },
    );
    return { dryRun: out.dryRun, auditId: out.audit.id, result: out.result };
  }

  async runPipeline(
    repoId: string,
    ref: string,
    variables: readonly CiVariable[],
  ): Promise<CiWriteResult> {
    const api = this.api(repoId);
    const out = await this.write(
      repoId,
      'ci.pipeline.create',
      ref,
      // Values can be secrets: the audit keeps only the names.
      { ref, variables: variables.map((v) => v.key) },
      () => api.createPipeline(ref, variables),
    );
    const pipeline = out.result ?? null;
    if (pipeline) this.watch(repoId, pipeline, [], TRIGGERED_WATCH_MS);
    return { dryRun: out.dryRun, auditId: out.auditId, pipeline, job: null };
  }

  async playJob(
    repoId: string,
    jobId: number,
    variables: readonly CiVariable[],
  ): Promise<CiWriteResult> {
    const api = this.api(repoId);
    const live = await api.getJob(jobId).catch(mapCiError);
    if (live.status !== 'manual' && live.status !== 'scheduled') {
      throw new CiActionError(
        409,
        'job_not_playable',
        `This job is ${live.status} now, not waiting to be played`,
        {
          status: live.status,
        },
      );
    }
    const out = await this.write(
      repoId,
      'ci.job.play',
      String(jobId),
      { job: live.name, stage: live.stage, variables: variables.map((v) => v.key) },
      () => api.playJob(jobId, variables),
    );
    return this.afterJobWrite(repoId, out);
  }

  async retryJob(repoId: string, jobId: number): Promise<CiWriteResult> {
    const api = this.api(repoId);
    const live = await api.getJob(jobId).catch(mapCiError);
    if (ciIsActive(live.status)) {
      throw new CiActionError(409, 'job_running', 'This job is still running', {
        status: live.status,
      });
    }
    const out = await this.write(repoId, 'ci.job.retry', String(jobId), { job: live.name }, () =>
      api.retryJob(jobId),
    );
    return this.afterJobWrite(repoId, out);
  }

  async cancelJob(repoId: string, jobId: number): Promise<CiWriteResult> {
    const api = this.api(repoId);
    const live = await api.getJob(jobId).catch(mapCiError);
    if (!ciIsActive(live.status)) {
      throw new CiActionError(409, 'job_not_running', `This job is ${live.status} already`, {
        status: live.status,
      });
    }
    const out = await this.write(repoId, 'ci.job.cancel', String(jobId), { job: live.name }, () =>
      api.cancelJob(jobId),
    );
    return this.afterJobWrite(repoId, out);
  }

  async retryPipeline(repoId: string, id: number): Promise<CiWriteResult> {
    const api = this.api(repoId);
    const live = await api.getPipeline(id).catch(mapCiError);
    if (ciIsActive(live.status)) {
      throw new CiActionError(409, 'pipeline_running', 'This pipeline is still running', {
        status: live.status,
      });
    }
    const out = await this.write(repoId, 'ci.pipeline.retry', String(id), { ref: live.ref }, () =>
      api.retryPipeline(id),
    );
    const pipeline = out.result ?? null;
    if (pipeline) this.watch(repoId, pipeline, [], TRIGGERED_WATCH_MS);
    return { dryRun: out.dryRun, auditId: out.auditId, pipeline, job: null };
  }

  async cancelPipeline(repoId: string, id: number): Promise<CiWriteResult> {
    const api = this.api(repoId);
    const live = await api.getPipeline(id).catch(mapCiError);
    if (!ciIsActive(live.status)) {
      throw new CiActionError(
        409,
        'pipeline_not_running',
        `This pipeline is ${live.status} already`,
        {
          status: live.status,
        },
      );
    }
    const out = await this.write(repoId, 'ci.pipeline.cancel', String(id), { ref: live.ref }, () =>
      api.cancelPipeline(id),
    );
    const pipeline = out.result ?? null;
    if (pipeline) this.schedule(500);
    return { dryRun: out.dryRun, auditId: out.auditId, pipeline, job: null };
  }

  private afterJobWrite(
    repoId: string,
    out: { dryRun: boolean; auditId: number; result: CiJob | null | undefined },
  ): CiWriteResult {
    const job = out.result ?? null;
    if (job) {
      // The job's pipeline is not in the answer: extend whatever watch covers this repo, and re-read soon.
      for (const w of this.watched.values()) {
        if (w.repoId === repoId) w.until = Math.max(w.until, this.now() + TRIGGERED_WATCH_MS);
      }
      this.schedule(1500);
    }
    return { dryRun: out.dryRun, auditId: out.auditId, pipeline: null, job };
  }

  // ───────────── watcher ─────────────

  private watch(repoId: string, p: CiPipeline, jobs: readonly CiJob[], forMs: number): void {
    const key = `${repoId}:${p.id}`;
    const prev = this.watched.get(key);
    const until = Math.max(prev?.until ?? 0, this.now() + forMs);
    const map = prev?.jobs ?? new Map<number, string>();
    if (!prev) for (const j of jobs) map.set(j.id, j.status);
    this.watched.set(key, {
      repoId,
      pipelineId: p.id,
      status: prev?.status ?? p.status,
      jobs: map,
      until,
      ref: p.ref,
    });
    if (this.watched.size > MAX_WATCHED) {
      const oldest = [...this.watched.entries()].sort((a, b) => a[1].until - b[1].until)[0];
      if (oldest) this.watched.delete(oldest[0]);
    }
    this.schedule(this.d.pollMs ?? 4000);
  }

  private schedule(ms: number): void {
    if (this.closed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.poll();
    }, ms);
    this.timer.unref?.();
  }

  private async poll(): Promise<void> {
    if (this.polling || this.closed) return;
    this.polling = true;
    let moving = false;
    try {
      const now = this.now();
      for (const [key, w] of [...this.watched.entries()]) {
        if (now > w.until && !ciIsActive(w.status)) {
          this.watched.delete(key);
          continue;
        }
        try {
          moving = (await this.refresh(w)) || moving;
        } catch (e) {
          this.d.log.debug({ repo: w.repoId, err: (e as Error).name }, 'ci watch read failed');
        }
        if (now > w.until + TRIGGERED_WATCH_MS) this.watched.delete(key);
      }
    } finally {
      this.polling = false;
    }
    if (this.watched.size > 0) this.schedule(moving ? (this.d.pollMs ?? 4000) : 15_000);
  }

  /** Re-reads one pipeline; emits when it or a job moved, notifies on finished deploys. True while it still moves. */
  private async refresh(w: Watched): Promise<boolean> {
    const api = this.api(w.repoId);
    const [p, jobs] = await Promise.all([
      api.getPipeline(w.pipelineId),
      api.listJobs(w.pipelineId),
    ]);
    let changed = p.status !== w.status;
    for (const j of jobs) {
      const before = w.jobs.get(j.id);
      if (before !== j.status) {
        changed = true;
        if (before !== undefined && ciIsActive(before) && !ciIsActive(j.status))
          this.jobFinished(w, p, j);
      }
      w.jobs.set(j.id, j.status);
    }
    w.status = p.status;
    if (changed) {
      this.d.bus?.emit({
        type: 'ci.pipeline.changed',
        repoId: w.repoId,
        pipelineId: p.id,
        status: p.status,
      });
    }
    return ciIsActive(p.status) || jobs.some((j) => ciIsActive(j.status));
  }

  private jobFinished(w: Watched, p: CiPipeline, j: CiJob): void {
    if (!this.d.notifier || j.bridge || !this.isDeploy(w.repoId, j.name)) return;
    if (j.status !== 'success' && j.status !== 'failed') return;
    const repoName = this.d.config.getRepoPublic(w.repoId)?.name ?? w.repoId;
    const ok = j.status === 'success';
    this.d.notifier.notifyCockpit({
      event: ok ? 'buildDone' : 'pipelineFailed',
      key: `deploy:${w.repoId}:${j.id}`,
      ttlMs: 24 * 60 * 60_000,
      title: `${ok ? '🚀' : '✖'} ${repoName} ${p.ref}: ${j.name} ${ok ? 'deployed' : 'failed'}`,
      body: ok ? `The ${j.name} job finished.` : `The ${j.name} job failed. Open its log in Relay.`,
      url: `/pipelines/${encodeURIComponent(w.repoId)}?pipeline=${p.id}&job=${j.id}`,
      tag: `deploy:${w.repoId}:${j.name}`,
      repoId: w.repoId,
      subject: null,
      say: { name: `${repoName} ${j.name}`, outcome: ok ? 'passed' : 'failed' },
    });
  }
}
