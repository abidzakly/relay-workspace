import {
  ciIsActive,
  DEFAULT_DEPLOY_JOB_RE,
  DEFAULT_PROTECTED_JOB_RE,
  laneBranches,
  PromoteConfigSchema,
  type Lane,
  type CiJob,
  type PromoteCandidate,
  type PromoteChain,
  type PromoteConfig,
  type PromoteConfigResponse,
  type PromoteDeploy,
  type PromoteRef,
  type RepoConfig,
  type VersionFile,
} from '@relay/shared';
import type { AuditWriter } from '../../audit/auditLog';
import type { ConfigStore } from '../../config/store';
import type { EventBus } from '../../sync/eventBus';
import type { Logger } from '../../util/logger';
import { ActionError } from '../actionError';
import { GitlabApiError } from '../gitlabService';
import { GitlabMergeApi } from '../gitlabMerge';
import type { HttpClient } from '../httpClient';
import { GitlabPromoteApi, toCandidate, type RawMr } from './gitlabPromote';

export class PromoteError extends ActionError {
  constructor(status: number, code: string, message?: string, details?: unknown) {
    super(status, code, message, details);
    this.name = 'PromoteError';
  }
}

export function mapPromoteGitlabError(e: unknown): never {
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
    throw new PromoteError(status, `gitlab_${e.kind}`, e.message);
  }
  throw e;
}

const stateKey = (repoId: string) => `promote.${repoId}`;
/** Pre-production branch names, most specific first. */
const TARGET_NAMES = ['pre-prod', 'preprod', 'pre-production', 'preproduction', 'pre_prod'];
/** Production branch names, most specific first. `main`/`master` only when they are not the merge branch. */
const PROD_NAMES = ['production', 'prod', 'master', 'main'];
const CHAIN_TTL_MS = 60_000;
/** Ancestor checks (one GitLab call each) for MRs nothing else placed. */
const MAX_ANCESTOR_CHECKS = 40;

/** The version inside a version file, or null. */
export function readVersion(file: VersionFile, text: string | null): string | null {
  if (text === null) return null;
  if (file === 'package.json') {
    try {
      const v = (JSON.parse(text) as { version?: unknown }).version;
      return typeof v === 'string' ? v : null;
    } catch {
      return null;
    }
  }
  const m = /^version:\s*["']?([^\s"'#]+)/m.exec(text);
  return m ? m[1]! : null;
}

const TRAILER_RE = /\(cherry picked from commit ([0-9a-f]{7,40})\)/g;
const MERGE_BRANCH_RE = /^Merge branch '([^']+)' into '([^']+)'/;
/** The team script's description lines: `- <label> (<short sha>) <subject>`. */
const PICK_LINE_RE = /^\s*[-*]\s+(\S+)\s+\(([0-9a-f]{4,40})\)/gm;

async function pool<T, R>(items: readonly T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]!);
      }
    }),
  );
  return out;
}

export interface PromoteServiceDeps {
  config: ConfigStore;
  audit: AuditWriter;
  http: HttpClient;
  log: Logger;
  bus?: EventBus;
  now?: () => number;
}

/**
 * Per repo: the promotion settings (detected from the project, kept once saved) and the chain from the merge branch to
 * the deployed tag: each branch's version, the newest tag, its deploy jobs, and which merged MRs are not on pre-prod yet.
 * Reads only.
 */
export class PromoteService {
  /** Keyed `<repo>:<lane>`. */
  private readonly cache = new Map<string, { at: number; chain: PromoteChain }>();
  private readonly now: () => number;

  constructor(private readonly d: PromoteServiceDeps) {
    this.now = d.now ?? Date.now;
  }

  repo(repoId: string): RepoConfig {
    const repo = this.d.config.getRepo(repoId);
    if (!repo) throw new PromoteError(404, 'repo_not_found', 'Unknown repo');
    if (!repo.gitlab.token || !repo.gitlab.projectId) {
      throw new PromoteError(
        409,
        'gitlab_not_configured',
        'This repo has no GitLab project or token',
      );
    }
    return repo;
  }

  api(repoId: string): GitlabPromoteApi {
    const repo = this.repo(repoId);
    const host = this.d.config.getGlobal().gitlab.host;
    if (!host)
      throw new PromoteError(409, 'gitlab_not_configured', 'GitLab host is not configured');
    return new GitlabPromoteApi(host, repo.gitlab.token, repo.gitlab.projectId, this.d.http);
  }

  /** Merging a promotion MR. A write: only through `guardedWrite`. */
  mergeApi(repoId: string): GitlabMergeApi {
    const repo = this.repo(repoId);
    const host = this.d.config.getGlobal().gitlab.host;
    if (!host)
      throw new PromoteError(409, 'gitlab_not_configured', 'GitLab host is not configured');
    return new GitlabMergeApi(host, repo.gitlab.token, repo.gitlab.projectId, this.d.http);
  }

  // ───────────── settings ─────────────

  saved(repoId: string): PromoteConfig | null {
    const raw = this.d.config.getState<unknown>(stateKey(repoId));
    const p = PromoteConfigSchema.safeParse(raw);
    return p.success ? p.data : null;
  }

  async config(repoId: string): Promise<PromoteConfigResponse> {
    const saved = this.saved(repoId);
    if (saved) return { config: saved, saved: true };
    return { config: await this.detect(repoId), saved: false };
  }

  /** What the project looks like: its kind, its pre-prod branch, a preview branch. Never saved by itself. */
  async detect(repoId: string): Promise<PromoteConfig> {
    const repo = this.repo(repoId);
    const api = this.api(repoId);
    const source = repo.baseBranch;
    try {
      const [pkg, pubspec, branches, prodExists] = await Promise.all([
        api.rawFile('package.json', source),
        api.rawFile('pubspec.yaml', source),
        api.listBranchNames('pre'),
        Promise.all(PROD_NAMES.map((n) => api.branchExists(n))),
      ]);
      const target = TARGET_NAMES.find((n) => branches.includes(n)) ?? null;
      const prod = PROD_NAMES.find((n, i) => prodExists[i] && n !== source && n !== target) ?? null;
      const preview = (await api.branchExists('preview')) ? 'preview' : null;
      const versionFile: VersionFile | null =
        pubspec !== null ? 'pubspec.yaml' : pkg !== null ? 'package.json' : null;
      return {
        kind: pubspec !== null ? 'flutter' : pkg !== null ? 'web' : 'other',
        sourceBranch: source,
        targetBranch: target,
        versionFile,
        bump: versionFile ? 'patch' : 'none',
        pickBranchPrefix: 'cherry-pick/',
        versionSourceBranch: preview,
        reviewer: repo.reviewers[0] ?? null,
        deployJobs: [],
        protectedJobs: [],
        prodBranch: prod,
        prodStrategy: 'merge',
      };
    } catch (e) {
      mapPromoteGitlabError(e);
    }
  }

  save(repoId: string, next: PromoteConfig): PromoteConfigResponse {
    this.repo(repoId);
    const before = this.saved(repoId);
    this.d.config.setState(stateKey(repoId), next);
    this.d.audit.write({
      actor: 'user',
      action: 'promote.settings',
      targetType: 'repo',
      targetId: repoId,
      before,
      after: next,
    });
    this.forget(repoId);
    this.d.bus?.emit({ type: 'settings.changed' });
    return { config: next, saved: true };
  }

  isDeployJob(repoId: string, name: string): boolean {
    const c = this.saved(repoId);
    return c && c.deployJobs.length > 0
      ? c.deployJobs.includes(name)
      : DEFAULT_DEPLOY_JOB_RE.test(name);
  }

  isProtectedJob(repoId: string, name: string): boolean {
    const c = this.saved(repoId);
    return c && c.protectedJobs.length > 0
      ? c.protectedJobs.includes(name)
      : DEFAULT_PROTECTED_JOB_RE.test(name);
  }

  // ───────────── the chain ─────────────

  forget(repoId: string): void {
    this.cache.delete(`${repoId}:preprod`);
    this.cache.delete(`${repoId}:prod`);
  }

  /**
   * The chain for one lane. For prod, source is pre-prod and target is prod: the candidates are what was merged into
   * pre-prod (cherry-pick and release MRs), each marked when prod already has it.
   */
  async chain(repoId: string, fresh = false, lane: Lane = 'preprod'): Promise<PromoteChain> {
    const key = `${repoId}:${lane}`;
    const hit = this.cache.get(key);
    if (!fresh && hit && this.now() - hit.at < CHAIN_TTL_MS) return hit.chain;
    const { config, saved } = await this.config(repoId);
    const branches = laneBranches(config, lane);
    // The candidate reads work on source -> target; for prod those are pre-prod -> prod.
    const laneConfig: PromoteConfig = {
      ...config,
      sourceBranch: branches.source ?? config.sourceBranch,
      targetBranch: lane === 'prod' && !branches.source ? null : branches.target,
    };
    const api = this.api(repoId);
    try {
      const ref = async (name: string | null): Promise<PromoteRef | null> => {
        if (!name) return null;
        const exists = await api.branchExists(name);
        const version =
          exists && config.versionFile
            ? readVersion(config.versionFile, await api.rawFile(config.versionFile, name))
            : null;
        return { name, version, exists };
      };
      const [source, target, versionSource, tags, deploy, picks] = await Promise.all([
        ref(laneConfig.sourceBranch),
        ref(laneConfig.targetBranch),
        lane === 'preprod' ? ref(config.versionSourceBranch) : Promise.resolve(null),
        api.listTagNames(),
        this.deploys(repoId, api),
        this.candidates(api, laneConfig),
      ]);
      const chain: PromoteChain = {
        lane,
        config,
        saved,
        source: source!,
        target,
        versionSource,
        latestTag: tags[0] ?? null,
        deploys: deploy.deploys,
        deployPipelineId: deploy.pipelineId,
        candidates: picks.candidates,
        truncated: picks.truncated,
        readAt: this.now(),
      };
      this.cache.set(key, { at: this.now(), chain });
      return chain;
    } catch (e) {
      mapPromoteGitlabError(e);
    }
  }

  private async deploys(
    repoId: string,
    api: GitlabPromoteApi,
  ): Promise<{ deploys: PromoteDeploy[]; pipelineId: number | null }> {
    const p = await api.newestTagPipeline();
    if (!p) return { deploys: [], pipelineId: null };
    const jobs: CiJob[] = await api.listJobs(p.id);
    const deploys = jobs
      .filter((j) => !j.bridge && this.isDeployJob(repoId, j.name))
      .sort((a, b) => a.id - b.id)
      .map((j) => ({
        name: j.name,
        status: j.status,
        jobId: j.id,
        pipelineId: p.id,
        ref: p.ref,
        finishedAt: j.finishedAt,
        protected: this.isProtectedJob(repoId, j.name),
      }));
    return { deploys, pipelineId: p.id };
  }

  /**
   * MRs merged into source, newest first, each marked when it is already on target:
   *  - merged:   target history has GitLab's "Merge branch '<its branch>' into '<target>'" (it went there directly);
   *  - trailer:  a target commit says "(cherry picked from commit <its sha>)" (`git cherry-pick -x`);
   *  - picked:   an earlier cherry-pick MR into target lists it (the team script's `- <label> (<sha>)` lines);
   *  - ancestor: its merge commit is already in target's history.
   */
  async candidates(
    api: GitlabPromoteApi,
    config: PromoteConfig,
  ): Promise<{ candidates: PromoteCandidate[]; truncated: boolean }> {
    const merged = await api.listMrsInto(config.sourceBranch, 'merged', 1);
    const mrs: RawMr[] = merged.mrs
      .filter((m) => m.mergedAt !== null)
      .sort((a, b) => Date.parse(b.mergedAt!) - Date.parse(a.mergedAt!));
    const out = mrs.map(toCandidate);
    const target = config.targetBranch;
    if (!target || out.length === 0) return { candidates: out, truncated: merged.truncated };

    const oldest = mrs[mrs.length - 1]!.mergedAt!;
    const since = new Date(Date.parse(oldest) - 14 * 86_400_000).toISOString();
    const [messages, intoTarget] = await Promise.all([
      api.commitMessages(target, since),
      api.listMrsInto(target, 'all', 1),
    ]);

    const trailers: string[] = [];
    const mergedBranches = new Set<string>();
    for (const msg of messages) {
      for (const m of msg.matchAll(TRAILER_RE)) trailers.push(m[1]!);
      const mb = MERGE_BRANCH_RE.exec(msg);
      if (mb && mb[2] === target) mergedBranches.add(mb[1]!);
    }
    const pickedLabels = new Set<string>();
    const pickedShas: string[] = [];
    for (const mr of intoTarget.mrs) {
      if (mr.state === 'closed') continue;
      if (mr.state === 'merged') mergedBranches.add(mr.sourceBranch);
      if (!mr.sourceBranch.startsWith(config.pickBranchPrefix)) continue;
      for (const m of mr.description.matchAll(PICK_LINE_RE)) {
        pickedLabels.add(m[1]!);
        pickedShas.push(m[2]!);
      }
    }
    const shaMatch = (sha: string | null, list: readonly string[]) =>
      sha !== null && list.some((s) => sha.startsWith(s) || s.startsWith(sha));

    for (const c of out) {
      if (mergedBranches.has(c.sourceBranch)) c.onTarget = 'merged';
      else if (shaMatch(c.pickSha, trailers)) c.onTarget = 'trailer';
      else if (
        pickedLabels.has(c.sourceBranch) ||
        pickedLabels.has(c.label) ||
        shaMatch(c.pickSha, pickedShas)
      )
        c.onTarget = 'picked';
    }
    const unplaced = out
      .filter((c) => c.onTarget === null && c.pickSha)
      .slice(0, MAX_ANCESTOR_CHECKS);
    await pool(unplaced, 6, async (c) => {
      const base = await api.mergeBase(target, c.pickSha!).catch(() => null);
      if (base !== null && base === c.pickSha) c.onTarget = 'ancestor';
    });
    return { candidates: out, truncated: merged.truncated };
  }

  /** True while any deploy on the chain still moves (the page re-reads then). */
  static moving(chain: PromoteChain): boolean {
    return chain.deploys.some((d) => ciIsActive(d.status));
  }
}
