import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isSafeBranchName } from '@relay/shared';
import type { RestackedBranch } from './branchOps';
import { CockpitHostError } from './host';
import { gateRestack } from './restackAnalyze';
import { git } from './workspaceFs';

/**
 * Restack: the parent MR got new pushes (a review fix) after its children were built on it. Each child's OWN commits
 * (`oldBase..child`) are replayed onto the parent's new head with `git rebase --onto`, in a temporary detached
 * worktree, so the user's checkout and any running session are never touched. The parent itself is never rewritten.
 *
 * Each rebased child must pass `dart analyze` (`restackAnalyze.ts`): a clean rebase can still break the code when the
 * parent renamed or moved a file. New analyzer errors stop the restack like a conflict does.
 *
 * All or nothing: a conflict in any child aborts that rebase, drops the worktree and pushes nothing. When every
 * child rebased cleanly, the old tips are kept under `refs/cockpit/pre-restack/<branch>` and ONE atomic push with a
 * lease per child (the origin tip this op read) moves them all.
 */

export interface RestackLink {
  /** The child branch to move. */
  branch: string;
  /** The branch it is built on: the parent, or an earlier link of this list (a grandchild). */
  on: string;
  /** The head of `on` the child was built on (the child's commits start right after it). */
  oldBase: string;
}

export interface RestackRequest {
  /** The branch whose new head the stack moves onto (never rewritten). */
  parent: string;
  /** Children in stack order: a link's `on` is the parent or a link listed before it. */
  links: RestackLink[];
}

export type RestackResult =
  | { ok: true; parentHead: string; restacked: RestackedBranch[] }
  | {
      ok: false;
      branch: string;
      conflicts: string[];
      /** The child's commit that did not apply (absent from an older host agent). */
      commit?: { sha: string; subject: string } | null;
      /** The rebase was clean but `dart analyze` found errors it introduced (absent from an older host agent). */
      analysis?: { errors: string[] } | null;
      message: string;
    };

const NO_EDITOR = { GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: 'true' };
const SHA_RE = /^[0-9a-f]{7,64}$/i;

export const revOrNull = async (cwd: string, ref: string): Promise<string | null> =>
  (
    await git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { allowExit: [1] })
  ).trim() || null;

export const isAncestor = async (cwd: string, a: string, b: string): Promise<boolean> =>
  (await git(cwd, ['merge-base', a, b], { allowExit: [1] })).trim() === a;

/** Branches checked out in any worktree of this clone: their local refs are left alone. */
export async function checkedOut(cwd: string): Promise<Set<string>> {
  const out = await git(cwd, ['worktree', 'list', '--porcelain']);
  return new Set(
    out
      .split('\n')
      .filter((l) => l.startsWith('branch refs/heads/'))
      .map((l) => l.slice('branch refs/heads/'.length).trim()),
  );
}

function validate(req: RestackRequest): void {
  const bad = (m: string) => new CockpitHostError('bad_ref', m, 422);
  if (!isSafeBranchName(req.parent)) throw bad('Unsafe parent branch.');
  if (req.links.length === 0) throw bad('Nothing to restack.');
  const known = new Set([req.parent]);
  for (const l of req.links) {
    if (!isSafeBranchName(l.branch) || !isSafeBranchName(l.on)) throw bad('Unsafe branch.');
    if (!SHA_RE.test(l.oldBase)) throw bad('Bad base sha.');
    if (!known.has(l.on)) throw bad(`${l.branch} is listed before the branch it is built on.`);
    if (known.has(l.branch)) throw bad(`${l.branch} is listed twice.`);
    known.add(l.branch);
  }
}

export async function restackChildren(cwd: string, req: RestackRequest): Promise<RestackResult> {
  validate(req);
  const branches = [req.parent, ...req.links.map((l) => l.branch)];
  await git(
    cwd,
    ['fetch', 'origin', ...branches.map((b) => `+refs/heads/${b}:refs/remotes/origin/${b}`)],
    {
      timeoutMs: 120_000,
    },
  );
  const parentHead = await revOrNull(cwd, `refs/remotes/origin/${req.parent}`);
  if (!parentHead) {
    throw new CockpitHostError('no_parent', `origin/${req.parent} does not exist.`, 409);
  }

  // Check every child before anything is rewritten.
  const seen = new Map<string, string>();
  for (const l of req.links) {
    const tip = await revOrNull(cwd, `refs/remotes/origin/${l.branch}`);
    if (!tip) throw new CockpitHostError('no_child', `origin/${l.branch} does not exist.`, 409);
    const base = await revOrNull(cwd, l.oldBase);
    if (!base || !(await isAncestor(cwd, base, tip))) {
      throw new CockpitHostError(
        'child_diverged',
        `${l.branch} is not built on ${l.oldBase.slice(0, 8)} any more: it changed since Relay read it.`,
        409,
      );
    }
    const merges = (await git(cwd, ['rev-list', '--merges', `${base}..${tip}`])).trim();
    if (merges) {
      throw new CockpitHostError(
        'child_has_merges',
        `${l.branch} has merge commits of its own: restack it by hand.`,
        409,
      );
    }
    seen.set(l.branch, tip);
  }

  const dir = await mkdtemp(join(tmpdir(), 'cockpit-restack-'));
  const wt = join(dir, 'wt');
  const newTip = new Map<string, string>([[req.parent, parentHead]]);
  const restacked: RestackedBranch[] = [];
  try {
    await git(cwd, ['worktree', 'add', '--detach', wt, parentHead]);
    for (const l of req.links) {
      const tip = seen.get(l.branch)!;
      const onto = newTip.get(l.on)!;
      // Already on the new head (restacked earlier, or the parent did not move): nothing to do.
      if (await isAncestor(cwd, onto, tip)) {
        newTip.set(l.branch, tip);
        continue;
      }
      await git(wt, ['checkout', '--detach', '--quiet', tip]);
      await git(wt, ['rebase', '--no-autostash', '--onto', onto, l.oldBase], {
        env: NO_EDITOR,
        allowExit: [1, 128],
      });
      const rebasing = (
        await git(wt, ['rev-parse', '-q', '--verify', 'REBASE_HEAD'], { allowExit: [1] })
      ).trim();
      if (rebasing) {
        const unmerged = (await git(wt, ['diff', '--name-only', '--diff-filter=U'])).trim();
        const [sha = '', subject = ''] = (
          await git(wt, ['log', '-1', '--format=%H%x1f%s', 'REBASE_HEAD']).catch(() => '')
        )
          .trim()
          .split('\x1f');
        await git(wt, ['rebase', '--abort']).catch(() => undefined);
        return {
          ok: false,
          branch: l.branch,
          conflicts: unmerged ? unmerged.split('\n') : [],
          commit: sha ? { sha, subject } : null,
          message: `Restacking ${l.branch} onto ${l.on} hit a conflict, so nothing was pushed.`,
        };
      }
      const head = (await git(wt, ['rev-parse', 'HEAD'])).trim();
      if (!(await isAncestor(cwd, onto, head))) {
        return {
          ok: false,
          branch: l.branch,
          conflicts: [],
          message: `git rebase did not move ${l.branch} onto ${l.on}, so nothing was pushed.`,
        };
      }
      const analysis = await gateRestack(wt, onto, head);
      if (analysis && !analysis.ok) {
        return {
          ok: false,
          branch: l.branch,
          conflicts: [],
          commit: null,
          analysis: { errors: analysis.errors },
          message: `dart analyze found errors in ${l.branch} after the restack onto ${l.on}, so nothing was pushed.`,
        };
      }
      newTip.set(l.branch, head);
      restacked.push({ branch: l.branch, oldHead: tip, newHead: head, pushed: true });
    }
  } finally {
    await git(cwd, ['worktree', 'remove', '--force', wt]).catch(() => undefined);
    await git(cwd, ['worktree', 'prune']).catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  }

  if (restacked.length === 0) return { ok: true, parentHead, restacked };

  for (const r of restacked) {
    await git(cwd, ['update-ref', `refs/cockpit/pre-restack/${r.branch}`, r.oldHead]);
  }
  try {
    await git(
      cwd,
      [
        'push',
        '--atomic',
        ...restacked.map((r) => `--force-with-lease=refs/heads/${r.branch}:${r.oldHead}`),
        'origin',
        ...restacked.map((r) => `${r.newHead}:refs/heads/${r.branch}`),
      ],
      { timeoutMs: 120_000 },
    );
  } catch (e) {
    throw new CockpitHostError(
      'push_rejected',
      `The push was refused, so nothing changed: a child branch moved since Relay read it, or the remote is unreachable. (${(e as Error).message.slice(0, 160)})`,
      409,
    );
  }

  // Local copies that sat on the old tip follow, unless a worktree has them checked out (the user's files stay).
  const busy = await checkedOut(cwd);
  for (const r of restacked) {
    if (busy.has(r.branch)) continue;
    await git(cwd, ['update-ref', `refs/heads/${r.branch}`, r.newHead, r.oldHead], {
      allowExit: [1, 128],
    }).catch(() => undefined);
  }
  await git(cwd, ['fetch', 'origin', ...restacked.map((r) => r.branch)]).catch(() => undefined);
  return { ok: true, parentHead, restacked };
}
