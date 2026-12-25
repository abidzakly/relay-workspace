import type { CiJob, CiPipeline, CiStage, CiVariable } from '@relay/shared';
import { GitlabClient } from './gitlab';
import { kindOf } from './gitlabDiscussions';
import { GitlabApiError } from './gitlabService';
import { HttpNetworkError, type HttpClient, type HttpResponse } from './httpClient';

/**
 * GitLab CI/CD REST v4 for one project: pipelines, jobs, logs, and the writes that start or stop them.
 * Reads throw a classified `GitlabApiError` on any non-2xx. WRITES (`create`, `play`, `retry`, `cancel`) are reached
 * only through `guardedWrite` (dry-run + audit) and are never retried (`GitlabClient.write`).
 * Errors carry kind + status + path only (never the token, headers or bodies).
 */

const rec = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const userName = (v: unknown): string | null => {
  const u = rec(v);
  return str(u.username) ?? str(u.name);
};

export function mapPipeline(raw: unknown): CiPipeline | null {
  const p = rec(raw);
  const id = num(p.id);
  if (id === null || id <= 0) return null;
  const iid = num(p.iid);
  return {
    id,
    iid: iid !== null && iid > 0 ? iid : null,
    ref: str(p.ref) ?? '',
    sha: str(p.sha) ?? '',
    tag: p.tag === true,
    status: str(p.status) ?? 'unknown',
    source: str(p.source),
    createdAt: str(p.created_at),
    updatedAt: str(p.updated_at),
    duration: num(p.duration),
    webUrl: str(p.web_url),
    user: userName(p.user),
  };
}

export function mapJob(raw: unknown, bridge = false): CiJob | null {
  const j = rec(raw);
  const id = num(j.id);
  if (id === null || id <= 0) return null;
  return {
    id,
    name: str(j.name) ?? '',
    stage: str(j.stage) ?? '',
    status: str(j.status) ?? 'unknown',
    allowFailure: j.allow_failure === true,
    bridge,
    startedAt: str(j.started_at),
    finishedAt: str(j.finished_at),
    duration: num(j.duration),
    webUrl: str(j.web_url),
    user: userName(j.user),
  };
}

/** Stages in the order their first job appears (GitLab lists jobs newest first, so the list is reversed by id). */
export function groupStages(jobs: readonly CiJob[]): CiStage[] {
  const sorted = [...jobs].sort((a, b) => a.id - b.id);
  const order: string[] = [];
  const by = new Map<string, CiJob[]>();
  for (const j of sorted) {
    if (!by.has(j.stage)) {
      by.set(j.stage, []);
      order.push(j.stage);
    }
    by.get(j.stage)!.push(j);
  }
  return order.map((name) => ({ name, jobs: by.get(name)! }));
}

export class GitlabPipelinesApi {
  private readonly client: GitlabClient;

  constructor(
    host: string,
    token: string,
    private readonly projectId: number,
    http: HttpClient,
  ) {
    this.client = new GitlabClient(host, token, http);
  }

  protected get base(): string {
    return `/projects/${this.projectId}`;
  }

  protected async read(path: string): Promise<HttpResponse> {
    const p = path.split('?')[0]!;
    let res: HttpResponse;
    try {
      res = await this.client.get(path);
    } catch (e) {
      if (e instanceof HttpNetworkError)
        throw new GitlabApiError('network', undefined, p, undefined, e.kind);
      throw e;
    }
    if (res.status < 200 || res.status >= 300)
      throw new GitlabApiError(kindOf(res.status), res.status, p);
    return res;
  }

  protected async send(path: string, body?: unknown): Promise<HttpResponse> {
    let res: HttpResponse;
    try {
      res = await this.client.write('POST', path, body);
    } catch (e) {
      if (e instanceof HttpNetworkError) throw new GitlabApiError('network', undefined, path);
      throw e;
    }
    if (res.status < 200 || res.status >= 300)
      throw new GitlabApiError(kindOf(res.status), res.status, path);
    return res;
  }

  protected static list(res: HttpResponse): unknown[] {
    return Array.isArray(res.json) ? res.json : [];
  }

  // ───────────── reads ─────────────

  async listPipelines(q: {
    ref?: string;
    scope?: string;
    status?: string;
    perPage?: number;
  }): Promise<CiPipeline[]> {
    const qs = new URLSearchParams({
      per_page: String(Math.min(Math.max(q.perPage ?? 25, 1), 100)),
      order_by: 'id',
      sort: 'desc',
      ...(q.ref ? { ref: q.ref } : {}),
      ...(q.scope ? { scope: q.scope } : {}),
      ...(q.status ? { status: q.status } : {}),
    });
    const res = await this.read(`${this.base}/pipelines?${qs.toString()}`);
    return GitlabPipelinesApi.list(res)
      .map((p) => mapPipeline(p))
      .filter((p): p is CiPipeline => p !== null);
  }

  async getPipeline(id: number): Promise<CiPipeline> {
    const res = await this.read(`${this.base}/pipelines/${id}`);
    const p = mapPipeline(res.json);
    if (!p) throw new GitlabApiError('bad_response', res.status, `${this.base}/pipelines/:id`);
    return p;
  }

  /** Jobs and trigger jobs (bridges) of one pipeline; retried attempts are left out. */
  async listJobs(pipelineId: number): Promise<CiJob[]> {
    const qs = 'per_page=100&include_retried=false';
    const [jobs, bridges] = await Promise.all([
      this.read(`${this.base}/pipelines/${pipelineId}/jobs?${qs}`),
      this.read(`${this.base}/pipelines/${pipelineId}/bridges?per_page=100`).catch(() => null),
    ]);
    const out: CiJob[] = [];
    for (const j of GitlabPipelinesApi.list(jobs)) {
      const m = mapJob(j);
      if (m) out.push(m);
    }
    for (const b of bridges ? GitlabPipelinesApi.list(bridges) : []) {
      const m = mapJob(b, true);
      if (m) out.push(m);
    }
    return out;
  }

  async getJob(jobId: number): Promise<CiJob> {
    const res = await this.read(`${this.base}/jobs/${jobId}`);
    const j = mapJob(res.json);
    if (!j) throw new GitlabApiError('bad_response', res.status, `${this.base}/jobs/:id`);
    return j;
  }

  /** The whole log as plain text (GitLab has no ranged read). Over the HTTP body cap it throws `network/too_large`. */
  async jobTrace(jobId: number): Promise<string> {
    const res = await this.read(`${this.base}/jobs/${jobId}/trace`);
    return res.text;
  }

  async listBranchNames(search?: string): Promise<string[]> {
    const qs = new URLSearchParams({ per_page: '50', ...(search ? { search } : {}) });
    const res = await this.read(`${this.base}/repository/branches?${qs.toString()}`);
    return GitlabPipelinesApi.list(res)
      .map((b) => str(rec(b).name))
      .filter((n): n is string => n !== null);
  }

  async listTagNames(search?: string): Promise<string[]> {
    const qs = new URLSearchParams({
      per_page: '30',
      order_by: 'updated',
      sort: 'desc',
      ...(search ? { search } : {}),
    });
    const res = await this.read(`${this.base}/repository/tags?${qs.toString()}`);
    return GitlabPipelinesApi.list(res)
      .map((t) => str(rec(t).name))
      .filter((n): n is string => n !== null);
  }

  async defaultBranch(): Promise<string | null> {
    const res = await this.read(this.base);
    return str(rec(res.json).default_branch);
  }

  // ───────────── writes (guardedWrite only) ─────────────

  async createPipeline(ref: string, variables: readonly CiVariable[]): Promise<CiPipeline | null> {
    const res = await this.send(`${this.base}/pipeline`, {
      ref,
      variables: variables.map((v) => ({ key: v.key, value: v.value, variable_type: 'env_var' })),
    });
    return mapPipeline(res.json);
  }

  async playJob(jobId: number, variables: readonly CiVariable[]): Promise<CiJob | null> {
    const res = await this.send(
      `${this.base}/jobs/${jobId}/play`,
      variables.length > 0
        ? { job_variables_attributes: variables.map((v) => ({ key: v.key, value: v.value })) }
        : undefined,
    );
    return mapJob(res.json);
  }

  async retryJob(jobId: number): Promise<CiJob | null> {
    return mapJob((await this.send(`${this.base}/jobs/${jobId}/retry`)).json);
  }

  async cancelJob(jobId: number): Promise<CiJob | null> {
    return mapJob((await this.send(`${this.base}/jobs/${jobId}/cancel`)).json);
  }

  async retryPipeline(id: number): Promise<CiPipeline | null> {
    return mapPipeline((await this.send(`${this.base}/pipelines/${id}/retry`)).json);
  }

  async cancelPipeline(id: number): Promise<CiPipeline | null> {
    return mapPipeline((await this.send(`${this.base}/pipelines/${id}/cancel`)).json);
  }
}
