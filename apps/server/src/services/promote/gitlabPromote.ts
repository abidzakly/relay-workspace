import { promoteLabel, type PromoteCandidate } from '@relay/shared';
import { GitlabApiError } from '../gitlabService';
import { GitlabPipelinesApi } from '../gitlabPipelines';

/**
 * The reads Promote needs on top of the pipeline API: merged MRs with their merge commits and descriptions, a branch's
 * recent commit messages, merge bases, files, and an MR's changed paths. Reads only: every write Promote makes goes
 * through `git push` in a workspace or `GitlabReleaseApi.createMr`, behind `guardedWrite`.
 */

const rec = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

export interface RawMr {
  iid: number;
  title: string;
  sourceBranch: string;
  targetBranch: string;
  state: string;
  description: string;
  author: string | null;
  mergedAt: string | null;
  mergeSha: string | null;
  squashSha: string | null;
  webUrl: string | null;
}

export function mapRawMergeRequest(raw: unknown): RawMr | null {
  const m = rec(raw);
  const iid = typeof m.iid === 'number' ? m.iid : null;
  if (iid === null || iid <= 0) return null;
  return {
    iid,
    title: str(m.title) ?? '',
    sourceBranch: str(m.source_branch) ?? '',
    targetBranch: str(m.target_branch) ?? '',
    state: str(m.state) ?? '',
    description: typeof m.description === 'string' ? m.description : '',
    author: str(rec(m.author).username),
    mergedAt: str(m.merged_at),
    mergeSha: str(m.merge_commit_sha),
    squashSha: str(m.squash_commit_sha),
    webUrl: str(m.web_url),
  };
}

export function toCandidate(m: RawMr): PromoteCandidate {
  return {
    iid: m.iid,
    title: m.title,
    sourceBranch: m.sourceBranch,
    label: promoteLabel(m.sourceBranch, m.title),
    author: m.author,
    mergedAt: m.mergedAt,
    // A squash-merged MR without a merge commit lands as its squash commit.
    pickSha: m.mergeSha ?? m.squashSha,
    webUrl: m.webUrl,
    onTarget: null,
  };
}

export class GitlabPromoteApi extends GitlabPipelinesApi {
  /** MRs into `target`, newest update first, up to `pages` pages of 100. */
  async listMrsInto(
    target: string,
    state: 'merged' | 'all' | 'opened',
    pages = 2,
  ): Promise<{ mrs: RawMr[]; truncated: boolean }> {
    const out: RawMr[] = [];
    for (let page = 1; page <= pages; page++) {
      const qs = new URLSearchParams({
        state,
        target_branch: target,
        order_by: 'updated_at',
        sort: 'desc',
        per_page: '100',
        page: String(page),
      });
      const res = await this.read(`${this.base}/merge_requests?${qs.toString()}`);
      const list = GitlabPipelinesApi.list(res);
      for (const r of list) {
        const m = mapRawMergeRequest(r);
        if (m) out.push(m);
      }
      const next = res.headers['x-next-page'];
      if (list.length < 100 || !next || next === '') return { mrs: out, truncated: false };
    }
    return { mrs: out, truncated: true };
  }

  /** Commit messages on `ref`, newest first (title + body), up to `pages` pages of 100. */
  async commitMessages(ref: string, since: string | null, pages = 3): Promise<string[]> {
    const out: string[] = [];
    for (let page = 1; page <= pages; page++) {
      const qs = new URLSearchParams({
        ref_name: ref,
        per_page: '100',
        page: String(page),
        ...(since ? { since } : {}),
      });
      const res = await this.read(`${this.base}/repository/commits?${qs.toString()}`);
      const list = GitlabPipelinesApi.list(res);
      for (const c of list) {
        const m = str(rec(c).message);
        if (m) out.push(m);
      }
      if (list.length < 100) break;
    }
    return out;
  }

  /** The merge base of two refs or SHAs; null when GitLab finds none. */
  async mergeBase(a: string, b: string): Promise<string | null> {
    const qs = new URLSearchParams();
    qs.append('refs[]', a);
    qs.append('refs[]', b);
    try {
      const res = await this.read(`${this.base}/repository/merge_base?${qs.toString()}`);
      return str(rec(res.json).id);
    } catch (e) {
      if (e instanceof GitlabApiError && (e.kind === 'not_found' || e.kind === 'bad_request'))
        return null;
      throw e;
    }
  }

  async branchExists(name: string): Promise<boolean> {
    try {
      await this.read(`${this.base}/repository/branches/${encodeURIComponent(name)}`);
      return true;
    } catch (e) {
      if (e instanceof GitlabApiError && e.kind === 'not_found') return false;
      throw e;
    }
  }

  /** A file's text on a ref; null when the file (or the ref) does not exist. */
  async rawFile(path: string, ref: string): Promise<string | null> {
    try {
      const res = await this.read(
        `${this.base}/repository/files/${encodeURIComponent(path)}/raw?ref=${encodeURIComponent(ref)}`,
      );
      return res.text;
    } catch (e) {
      if (e instanceof GitlabApiError && e.kind === 'not_found') return null;
      throw e;
    }
  }

  /** Paths an MR changed (old and new names), at most 300. */
  async mrPaths(iid: number): Promise<string[]> {
    const out = new Set<string>();
    for (let page = 1; page <= 3; page++) {
      const res = await this.read(
        `${this.base}/merge_requests/${iid}/diffs?per_page=100&page=${page}`,
      );
      const list = GitlabPipelinesApi.list(res);
      for (const d of list) {
        const x = rec(d);
        const a = str(x.old_path);
        const b = str(x.new_path);
        if (a) out.add(a);
        if (b) out.add(b);
      }
      if (list.length < 100) break;
    }
    return [...out];
  }

  /** Paths changed between two refs (`from...to`, merge-base compare), at most what GitLab returns. */
  async comparePaths(from: string, to: string): Promise<string[]> {
    const qs = new URLSearchParams({ from, to, straight: 'false' });
    const res = await this.read(`${this.base}/repository/compare?${qs.toString()}`);
    const diffs = rec(res.json).diffs;
    const out = new Set<string>();
    if (Array.isArray(diffs)) {
      for (const d of diffs) {
        const x = rec(d);
        const a = str(x.old_path);
        const b = str(x.new_path);
        if (a) out.add(a);
        if (b) out.add(b);
      }
    }
    return [...out];
  }

  /** Jobs of the newest pipeline on a tag; null when there is none. */
  async newestTagPipeline(): Promise<{ id: number; ref: string } | null> {
    const list = await this.listPipelines({ scope: 'tags', perPage: 1 });
    const p = list[0];
    return p ? { id: p.id, ref: p.ref } : null;
  }

  /** One MR as Promote needs it after opening it: is it merged, and can it be. */
  async getMr(iid: number): Promise<{
    state: string;
    draft: boolean;
    hasConflicts: boolean;
    mergeStatus: string | null;
    mergeSha: string | null;
    webUrl: string | null;
  }> {
    const res = await this.read(`${this.base}/merge_requests/${iid}`);
    const m = rec(res.json);
    return {
      state: str(m.state) ?? '',
      draft: m.draft === true || m.work_in_progress === true,
      hasConflicts: m.has_conflicts === true,
      mergeStatus: str(m.detailed_merge_status) ?? str(m.merge_status),
      mergeSha: str(m.merge_commit_sha) ?? str(m.squash_commit_sha),
      webUrl: str(m.web_url),
    };
  }

  /** A branch's newest commit; null when the branch does not exist. */
  async branchHead(name: string): Promise<{ sha: string; title: string } | null> {
    try {
      const res = await this.read(`${this.base}/repository/branches/${encodeURIComponent(name)}`);
      const c = rec(rec(res.json).commit);
      const sha = str(c.id);
      return sha ? { sha, title: str(c.title) ?? '' } : null;
    } catch (e) {
      if (e instanceof GitlabApiError && e.kind === 'not_found') return null;
      throw e;
    }
  }

  // ───────────── writes (guardedWrite only) ─────────────

  /** A GitLab user's id by username; null when there is no such user. */
  async findUserId(username: string): Promise<number | null> {
    const res = await this.read(`/users?${new URLSearchParams({ username }).toString()}`);
    for (const u of GitlabPipelinesApi.list(res)) {
      const x = rec(u);
      if (typeof x.id === 'number' && str(x.username)?.toLowerCase() === username.toLowerCase())
        return x.id;
    }
    return null;
  }

  /** Opens the promotion MR: source branch deleted on merge, never squashed (the picks stay as they are). */
  async createMr(input: {
    sourceBranch: string;
    targetBranch: string;
    title: string;
    description: string;
    reviewerIds: number[];
    assigneeId: number | null;
  }): Promise<{ iid: number; url: string | null }> {
    const res = await this.send(`${this.base}/merge_requests`, {
      source_branch: input.sourceBranch,
      target_branch: input.targetBranch,
      title: input.title,
      description: input.description,
      reviewer_ids: input.reviewerIds,
      ...(input.assigneeId !== null ? { assignee_id: input.assigneeId } : {}),
      remove_source_branch: true,
      squash: false,
    });
    const m = mapRawMergeRequest(res.json);
    if (!m) throw new GitlabApiError('bad_response', res.status, `${this.base}/merge_requests`);
    return { iid: m.iid, url: m.webUrl };
  }
}
