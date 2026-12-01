import { and, eq, inArray } from 'drizzle-orm';
import {
  ancestorsOf,
  isReservedBranch,
  type BranchListResult,
  type CommitSummary,
  type MrNextItem,
  type MrNextReason,
  type MrNextResult,
} from '@relay/shared';
import type { ConfigStore } from '../config/store';
import type { AppDb } from '../db';
import { mrs } from '../db/schema';
import type { Logger } from '../util/logger';
import { ActionError } from './actionError';
import { GitlabService } from './gitlabService';
import type { HttpClient } from './httpClient';
import { mapGitlabError } from './mrActions';

/**
 * Create MR → "Up next": which branches still need an MR after one was made for `after`, and why in that order.
 * Reads the Branches page's list (local + GitLab) and one GitLab compare per candidate, so it stays a handful of calls.
 */

/** Candidates compared with GitLab, newest first. A few more wait behind `truncated`. */
const MAX_CANDIDATES = 12;

export interface MrNextDeps {
  config: ConfigStore;
  store: AppDb;
  http: HttpClient;
  log: Logger;
  /** The Branches page's list (BranchesService.list). */
  branchList: (repoId: string) => Promise<BranchListResult>;
}

/** A branch with its commits (`base...branch`, newest first) and the head other branches may be built on. */
export interface RankInput {
  branch: string;
  headSha: string | null;
  commits: readonly CommitSummary[];
  card: { title: string } | null;
}

export interface RankPool {
  /** The branch just sent for an MR. */
  after: { branch: string; headSha: string | null };
  /** Open MRs into the base: a parent with an MR does not block. */
  openMrs: readonly { branch: string; headSha: string | null }[];
}

const RANK: Record<MrNextReason, number> = {
  stacked_on_created: 0,
  no_mr: 1,
  parent_without_mr: 2,
};

/** Places each candidate on its direct parent and orders the list. Pure. */
export function rankNext(candidates: readonly RankInput[], pool: RankPool): MrNextItem[] {
  type Node = {
    key: string;
    branch: string;
    headSha: string | null;
    kind: 'after' | 'mr' | 'cand';
  };
  const nodes: Node[] = [
    { key: 'after', branch: pool.after.branch, headSha: pool.after.headSha, kind: 'after' },
    ...pool.openMrs.map((m, i) => ({
      key: `mr:${i}`,
      branch: m.branch,
      headSha: m.headSha,
      kind: 'mr' as const,
    })),
    ...candidates.map((c) => ({
      key: `cand:${c.branch}`,
      branch: c.branch,
      headSha: c.headSha,
      kind: 'cand' as const,
    })),
  ];
  const items = candidates.map((c) => {
    const shas = c.commits.map((x) => x.id.toLowerCase());
    const anc = ancestorsOf(
      { key: `cand:${c.branch}`, headSha: c.headSha, commits: shas },
      nodes.filter((n) => n.branch !== c.branch),
    );
    // Direct parent: the ancestor whose head is newest in this branch's history (first in the newest-first list).
    const at = (n: Node) => shas.indexOf((n.headSha ?? '').toLowerCase());
    anc.sort((a, b) => at(a) - at(b));
    const parent = anc[0] ?? null;
    const own = parent ? c.commits.slice(0, at(parent)) : c.commits;
    const first = own[own.length - 1];
    const reason: MrNextReason =
      parent?.kind === 'after'
        ? 'stacked_on_created'
        : parent?.kind === 'cand'
          ? 'parent_without_mr'
          : 'no_mr';
    return {
      branch: c.branch,
      reason,
      parentBranch: reason === 'no_mr' ? null : (parent?.branch ?? null),
      createdAt: first ? (first.authoredAt ?? first.createdAt ?? null) : null,
      createdAtSource: 'first_commit' as const,
      commitCount: own.length,
      card: c.card,
    };
  });
  return items
    .filter((i) => i.commitCount > 0)
    .sort(
      (a, b) =>
        RANK[a.reason] - RANK[b.reason] ||
        // Waiting longest first; unknown dates last.
        (a.createdAt ?? Number.MAX_SAFE_INTEGER) - (b.createdAt ?? Number.MAX_SAFE_INTEGER) ||
        a.branch.localeCompare(b.branch),
    );
}

export class MrNextService {
  constructor(private readonly d: MrNextDeps) {}

  /** Source branches that already have an MR in the local cache (open or merged): never suggested. */
  private branchesWithMr(repoId: string): Set<string> {
    return new Set(
      this.d.store.db
        .select({ branch: mrs.sourceBranch })
        .from(mrs)
        .where(and(eq(mrs.repoId, repoId), inArray(mrs.state, ['opened', 'locked', 'merged'])))
        .all()
        .map((r) => r.branch),
    );
  }

  async next(repoId: string, after: string): Promise<MrNextResult> {
    const repo = this.d.config.getRepo(repoId);
    if (!repo) throw new ActionError(404, 'repo_not_found', 'Unknown repository');
    let svc: GitlabService;
    try {
      svc = GitlabService.forRepo(this.d.config, repoId, {
        http: this.d.http,
        store: this.d.store,
        log: this.d.log,
      });
    } catch {
      throw new ActionError(409, 'gitlab_not_configured', 'GitLab host is not configured');
    }
    const base = repo.baseBranch;
    const [list, open] = await Promise.all([
      this.d.branchList(repoId),
      svc.listOpenMrsInto(base).catch((e: unknown) => mapGitlabError(e)),
    ]);
    const withMr = this.branchesWithMr(repoId);
    for (const m of open.mrs) withMr.add(m.sourceBranch);
    const afterRow = list.rows.find((r) => r.name === after) ?? null;

    const eligible = list.rows
      .filter(
        (r) =>
          r.remote &&
          !r.isBase &&
          !r.merged &&
          !r.protected &&
          r.mr === null &&
          r.mine !== false &&
          r.name !== after &&
          r.name !== base &&
          !isReservedBranch(r.name) &&
          !withMr.has(r.name),
      )
      .sort((a, b) => (b.committedAt ?? 0) - (a.committedAt ?? 0));
    const picked = eligible.slice(0, MAX_CANDIDATES);

    const compared = await Promise.all(
      picked.map(async (r): Promise<RankInput | null> => {
        try {
          const c = await svc.compare(base, r.name);
          return {
            branch: r.name,
            headSha: c.commits[0]?.id ?? r.sha,
            commits: c.commits,
            card: r.card ? { title: r.card.title } : null,
          };
        } catch (e) {
          this.d.log.debug(
            { repo: repoId, branch: r.name, err: (e as Error).message },
            'next: compare failed',
          );
          return null;
        }
      }),
    );

    const items = rankNext(
      compared.filter((c): c is RankInput => c !== null),
      {
        after: { branch: after, headSha: afterRow?.sha ?? null },
        openMrs: open.mrs
          .filter((m) => m.sourceBranch !== after)
          .map((m) => ({ branch: m.sourceBranch, headSha: m.headSha ?? null })),
      },
    );
    return { repoId, after, items, truncated: eligible.length > picked.length };
  }
}
