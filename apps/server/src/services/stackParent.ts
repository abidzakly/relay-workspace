import { ancestorsOf } from '@relay/shared';
import type { GitlabService } from './gitlabService';

/**
 * Stack parent of a branch, shared by Code Review, the Review Deck (MR, compare and local) and Create MR.
 * A stacked branch carries its parent's commits; its own changes start at the nearest parent's head.
 */

type Compared = Awaited<ReturnType<GitlabService['compare']>>;

export type BranchHeads = () =>
  readonly { branch: string; sha: string }[] | Promise<readonly { branch: string; sha: string }[]>;

/** The GitLab reads the lookup needs (a configured repo's `GitlabService`). */
export type StackGitlab = Pick<GitlabService, 'compare' | 'listOpenMrsInto'>;

export interface StackParent {
  /** `base...branch`, the full compare. */
  full: Compared;
  /** Nearest open parent (MR into `base`, or a pushed branch without MR); null = not stacked, or lookup failed. */
  parent: { branch: string; headSha: string } | null;
  /** true = the parent lookup failed, so "no parent" is not known for sure. */
  failed: boolean;
}

/**
 * Nearest stack parent of `branch` among the open MRs into `base` and the pushed heads. Parent = a candidate whose
 * head is one of `base...branch`'s commits, the newest such head wins. Throws only when the full compare fails.
 */
export async function findStackParent(
  gitlab: StackGitlab,
  base: string,
  branch: string,
  branchHeads?: BranchHeads,
  full?: Compared,
): Promise<StackParent> {
  const all = full ?? (await gitlab.compare(base, branch));
  try {
    const [open, heads] = await Promise.all([
      gitlab.listOpenMrsInto(base),
      Promise.resolve(branchHeads?.() ?? []),
    ]);
    const candidates = [
      ...open.mrs
        .filter((m) => m.sourceBranch !== branch)
        .map((m) => ({ key: `!${m.iid}`, branch: m.sourceBranch, headSha: m.headSha ?? null })),
      ...heads
        .filter((h) => h.branch !== branch && !open.mrs.some((m) => m.sourceBranch === h.branch))
        .map((h) => ({ key: `branch:${h.branch}`, branch: h.branch, headSha: h.sha })),
    ];
    const commits = all.commits.map((c) => c.id.toLowerCase());
    const anc = ancestorsOf({ key: 'self', headSha: commits[0] ?? null, commits }, candidates);
    // Nearest parent = its head is the newest among the ancestors' heads.
    const idx = (h: string | null) => commits.indexOf((h ?? '').toLowerCase());
    anc.sort((a, b) => idx(a.headSha) - idx(b.headSha));
    const p = anc[0];
    return {
      full: all,
      parent: p?.headSha ? { branch: p.branch, headSha: p.headSha } : null,
      failed: false,
    };
  } catch {
    return { full: all, parent: null, failed: true };
  }
}

/**
 * `base...branch` limited to the branch's own commits: on a stacked branch the diff starts at the nearest open parent's
 * head instead of the base. `parent` = that branch. Falls back to the full compare when no parent is found or any
 * lookup fails (`failed` tells the two apart).
 */
export async function ownCommitsCompare(
  gitlab: StackGitlab,
  base: string,
  branch: string,
  branchHeads?: BranchHeads,
  full?: Compared,
): Promise<{ compare: Compared; parent: string | null; failed: boolean }> {
  let found: StackParent;
  try {
    found = await findStackParent(gitlab, base, branch, branchHeads, full);
  } catch {
    return { compare: full ?? (await gitlab.compare(base, branch)), parent: null, failed: true };
  }
  if (!found.parent) return { compare: found.full, parent: null, failed: found.failed };
  try {
    return {
      compare: await gitlab.compare(found.parent.headSha, branch),
      parent: found.parent.branch,
      failed: false,
    };
  } catch {
    return { compare: found.full, parent: null, failed: true };
  }
}
