import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isSafeBranchName } from '@relay/shared';
import { CockpitHostError } from './host';
import { git, wsStatus } from './workspaceFs';

/**
 * Branch history ops for the Test Bench. Run where the workspace is (the Mac), with the same
 * `git()` as every workspace op.
 *
 *  - `wsLog`: commits in `base..HEAD` with their trailers (`Test-Finding`, `Deck-Note`), local commits included.
 *  - `squashForMr`: "1 MR = 1 commit" before the MR exists. Every commit since the base becomes the branch's first
 *    commit (its message and author, minus the app's own `Test-Finding` / `Deck-Note` trailers), then ONE push with `--force-with-lease`
 *    against the remote-tracking value this clone last saw. The tree must be byte-identical before and after.
 *    The server calls it only after confirming no MR is open for the branch. Branches built on this one make it
 *    refuse (`has_children`), unless `restack` rebuilds them on the squashed commit in the same atomic push.
 */

export interface WsCommit {
  sha: string;
  subject: string;
  /** Trailer key → values, keys as written (e.g. `Test-Finding`). */
  trailers: Record<string, string[]>;
}

export interface RestackedBranch {
  branch: string;
  oldHead: string;
  newHead: string;
  /** Whether `origin/<branch>` was rewritten (false = a local-only branch, its local ref moved). */
  pushed: boolean;
}

export interface SquashResult {
  /** HEAD before / after; equal when there was nothing to squash. */
  oldHead: string;
  newHead: string;
  squashed: number;
  pushed: boolean;
  /** The pre-squash head is kept here for an undo by hand. */
  backupRef: string | null;
  /** Branches built on this one, rebuilt on the squashed commit (`restack`). Absent from an older host agent. */
  restacked?: RestackedBranch[];
}

export interface SquashOptions {
  /**
   * Rebuild every branch built on this one on top of the squashed commit (local refs and `origin`), in the same
   * atomic push. Without it, such branches make the squash refuse with `has_children`.
   */
  restack?: boolean | undefined;
}

const LOG_MAX = 200;
const FIELD = '\x1f';
const RECORD = '\x1e';
const TRAILER_RE = /^([A-Za-z][A-Za-z0-9-]{0,40}):\s?(.+)$/;
const FIXUP_RE = /^(fixup|squash|amend)! /;

function safeRef(ref: string, what: string): string {
  // `origin/<branch>` or a branch: never an option, never a range.
  const bare = ref.startsWith('origin/') ? ref.slice(7) : ref;
  if (!isSafeBranchName(bare)) throw new CockpitHostError('bad_ref', `Unsafe ${what}.`, 422);
  return ref;
}

/** Trailers = `Key: value` lines of the message's last paragraph. Pure. */
export function parseTrailers(message: string): Record<string, string[]> {
  const paras = message.trim().split(/\n\s*\n/);
  const last = paras.length > 1 ? paras.at(-1)! : '';
  const out: Record<string, string[]> = {};
  for (const line of last.split('\n')) {
    const m = TRAILER_RE.exec(line.trim());
    if (!m) continue;
    (out[m[1]!] ??= []).push(m[2]!.trim());
  }
  return out;
}

/** Trailers that only this app reads: they tie a local commit to a finding or a deck note. Never sent to an MR. */
const INTERNAL_TRAILER_RE = /^(Test-Finding|Deck-Note):/i;

/** The message holds a trailer line only this app reads. Pure. */
export function hasInternalTrailers(message: string): boolean {
  return message.split('\n').some((l) => INTERNAL_TRAILER_RE.test(l.trim()));
}

/**
 * The squashed message: the first commit's message without the trailers only this app reads (`Test-Finding`,
 * `Deck-Note`). They are internal ids a reviewer has no use for; the bench lands its fixes before the squash. Pure.
 */
export function squashMessage(first: string): string {
  const body = first
    .split('\n')
    .filter((l) => !INTERNAL_TRAILER_RE.test(l.trim()))
    .join('\n')
    .trimEnd();
  return `${body}\n`;
}

export async function wsLog(cwd: string, base: string): Promise<WsCommit[]> {
  safeRef(base, 'base');
  const out = await git(cwd, [
    'log',
    `--max-count=${LOG_MAX}`,
    `--format=%H${FIELD}%B${RECORD}`,
    `${base}..HEAD`,
  ]);
  return out
    .split(RECORD)
    .map((r) => r.replace(/^\n/, ''))
    .filter((r) => r.includes(FIELD))
    .map((r) => {
      const [sha, msg = ''] = r.split(FIELD);
      return { sha: sha!.trim(), subject: msg.split('\n')[0] ?? '', trailers: parseTrailers(msg) };
    });
}

const revOrNull = async (cwd: string, ref: string): Promise<string | null> =>
  (
    await git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { allowExit: [1] })
  ).trim() || null;

/** `a` (a full sha) is in `b`'s history. */
const isAncestor = async (cwd: string, a: string, b: string): Promise<boolean> =>
  (await git(cwd, ['merge-base', a, b], { allowExit: [1] })).trim() === a;

/** Branches (local or on origin) whose history holds `head`, other than `branch` itself. Names without `origin/`. */
async function childrenOf(cwd: string, branch: string, head: string): Promise<string[]> {
  const refs = (
    await git(cwd, [
      'for-each-ref',
      '--format=%(refname:short)',
      '--contains',
      head,
      'refs/heads',
      'refs/remotes/origin',
    ])
  )
    .split('\n')
    .map((s) => s.trim())
    .filter((r) => r && r !== 'origin/HEAD' && r !== 'origin');
  const names = refs.map((r) => (r.startsWith('origin/') ? r.slice(7) : r));
  return [...new Set(names)].filter((n) => n !== branch);
}

interface ChildPlan {
  branch: string;
  /** The tip that gets rebuilt: the local branch, or origin's when there is no local one. */
  tip: string;
  local: string | null;
  remote: string | null;
}

/** Checks every child before anything is rewritten: one tip each, no merge commits, built on `oldHead`. */
async function planChildren(cwd: string, oldHead: string, names: string[]): Promise<ChildPlan[]> {
  const out: ChildPlan[] = [];
  for (const c of names) {
    if (!isSafeBranchName(c)) throw new CockpitHostError('bad_ref', `Unsafe branch ${c}.`, 422);
    const local = await revOrNull(cwd, `refs/heads/${c}`);
    const remote = await revOrNull(cwd, `refs/remotes/origin/${c}`);
    let tip = local ?? remote;
    if (local && remote && local !== remote) {
      if (!(await isAncestor(cwd, remote, local))) {
        throw new CockpitHostError(
          'child_diverged',
          `${c} differs between this clone and origin: pull it (or push it) first, then try again.`,
          409,
        );
      }
      tip = local;
    }
    if (!tip || !(await isAncestor(cwd, oldHead, tip))) {
      throw new CockpitHostError(
        'child_diverged',
        `${c} is not built on the current head of this branch: pull it first, then try again.`,
        409,
      );
    }
    const merges = (await git(cwd, ['rev-list', '--merges', `${oldHead}..${tip}`])).trim();
    if (merges) {
      throw new CockpitHostError(
        'child_has_merges',
        `${c} has merge commits on top of this branch: restack it by hand.`,
        409,
      );
    }
    out.push({ branch: c, tip, local, remote });
  }
  return out;
}

/**
 * Rebuilds each child's own commits on `newHead` with `git commit-tree`: same trees, messages and authors, new
 * parents. The squash keeps the tree byte-identical, so nothing can conflict and no working tree is touched.
 * Returns old tip → new tip. One sha map is shared, so a branch stacked on another child lands on its rebuilt parent.
 */
async function rebuildChildren(
  cwd: string,
  oldHead: string,
  newHead: string,
  plans: ChildPlan[],
  dir: string,
): Promise<Map<string, string>> {
  const map = new Map<string, string>([[oldHead, newHead]]);
  for (const p of plans) {
    const shas = (await git(cwd, ['rev-list', '--reverse', '--topo-order', `${oldHead}..${p.tip}`]))
      .split('\n')
      .filter(Boolean);
    for (const sha of shas) {
      if (map.has(sha)) continue;
      const [parent = '', tree = '', name = '', email = '', date = ''] = (
        await git(cwd, ['log', '-1', `--format=%P${FIELD}%T${FIELD}%an${FIELD}%ae${FIELD}%aI`, sha])
      )
        .trim()
        .split(FIELD);
      const newParent = map.get(parent.trim());
      if (!newParent) {
        throw new CockpitHostError(
          'child_has_merges',
          `${p.branch} could not be rebuilt: commit ${sha.slice(0, 8)} has an unexpected parent.`,
          409,
        );
      }
      const file = join(dir, `MSG-${sha}`);
      await writeFile(file, await git(cwd, ['log', '-1', '--format=%B', sha]));
      const rebuilt = (
        await git(cwd, ['commit-tree', tree, '-p', newParent, '-F', file], {
          env: { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: date },
        })
      ).trim();
      map.set(sha, rebuilt);
    }
  }
  return map;
}

export async function squashForMr(
  cwd: string,
  branch: string,
  base: string,
  opts: SquashOptions = {},
): Promise<SquashResult> {
  safeRef(base, 'base');
  if (!isSafeBranchName(branch)) throw new CockpitHostError('bad_ref', 'Unsafe branch.', 422);
  const st = await wsStatus(cwd);
  if (st.branch !== branch) {
    throw new CockpitHostError(
      'wrong_branch',
      `The workspace is on ${st.branch ?? 'a detached HEAD'}, not ${branch}.`,
      409,
    );
  }
  if (st.dirty.some((d) => d.code !== '??')) {
    throw new CockpitHostError('dirty', 'Commit or stash the changes in the workspace first.', 409);
  }
  const oldHead = (await git(cwd, ['rev-parse', 'HEAD'])).trim();
  const mergeBase = (await git(cwd, ['merge-base', base, 'HEAD'])).trim();
  const shas = (await git(cwd, ['rev-list', '--reverse', `${mergeBase}..HEAD`]))
    .split('\n')
    .filter(Boolean);
  if (shas.length === 0)
    throw new CockpitHostError('no_commits', 'The branch has no commits of its own.', 409);
  // One commit is rewritten too when its message still holds a trailer only this app reads: it never reaches the MR.
  const rewrite =
    shas.length > 1 || hasInternalTrailers(await git(cwd, ['log', '-1', '--format=%B', shas[0]!]));

  // Branches built on this one keep their parent when there is nothing to squash. Otherwise they would lose it:
  // refuse, unless the caller asked to rebuild them on the squashed commit.
  let children: ChildPlan[] = [];
  if (rewrite) {
    const names = await childrenOf(cwd, branch, oldHead);
    if (names.length && !opts.restack) {
      throw new CockpitHostError(
        'has_children',
        `Other branches are built on this one (${names.slice(0, 3).join(', ')}${names.length > 3 ? ', …' : ''}): squash them by hand.`,
        409,
        { children: names },
      );
    }
    children = await planChildren(cwd, oldHead, names);
  }

  const tracking = await revOrNull(cwd, `refs/remotes/origin/${branch}`);

  let newHead = oldHead;
  let backupRef: string | null = null;
  const restacked: RestackedBranch[] = [];
  /** Local child refs moved so far: put back if anything later fails. */
  const movedLocal: { ref: string; old: string }[] = [];
  const undo = async () => {
    // Same files, so only HEAD moves (a no-op when it is still `oldHead`).
    await git(cwd, ['reset', '--soft', oldHead]).catch(() => {});
    for (const m of movedLocal) await git(cwd, ['update-ref', m.ref, m.old]).catch(() => {});
  };
  if (rewrite) {
    const messages = await Promise.all(shas.map((s) => git(cwd, ['log', '-1', '--format=%B', s])));
    const firstIdx = Math.max(
      0,
      messages.findIndex((m) => !FIXUP_RE.test(m)),
    );
    const first = shas[firstIdx]!;
    const msg = squashMessage(messages[firstIdx]!);
    const author = (await git(cwd, ['log', '-1', '--format=%an <%ae>%x1f%aI', first]))
      .trim()
      .split(FIELD);
    const oldTree = (await git(cwd, ['rev-parse', 'HEAD^{tree}'])).trim();

    backupRef = `refs/cockpit/pre-squash/${branch}`;
    await git(cwd, ['update-ref', backupRef, oldHead]);
    const dir = await mkdtemp(join(tmpdir(), 'cockpit-squash-'));
    try {
      const file = join(dir, 'MSG');
      await writeFile(file, msg);
      await git(cwd, ['reset', '--soft', mergeBase]);
      await git(cwd, [
        'commit',
        '--no-verify',
        `--author=${author[0]}`,
        `--date=${author[1]}`,
        '-F',
        file,
      ]);
      newHead = (await git(cwd, ['rev-parse', 'HEAD'])).trim();
      const newTree = (await git(cwd, ['rev-parse', 'HEAD^{tree}'])).trim();
      if (newTree !== oldTree) {
        throw new CockpitHostError(
          'tree_changed',
          'The squash changed the files; nothing was pushed.',
          500,
        );
      }
      if (children.length) {
        const map = await rebuildChildren(cwd, oldHead, newHead, children, dir);
        for (const c of children) {
          const tip = map.get(c.tip)!;
          await git(cwd, ['update-ref', `refs/cockpit/pre-squash/${c.branch}`, c.tip]);
          if (c.local) {
            await git(cwd, ['update-ref', `refs/heads/${c.branch}`, tip, c.local]);
            movedLocal.push({ ref: `refs/heads/${c.branch}`, old: c.local });
          }
          restacked.push({ branch: c.branch, oldHead: c.tip, newHead: tip, pushed: !!c.remote });
        }
      }
    } catch (e) {
      await undo();
      throw e;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  // Only children that exist on origin are pushed: a local-only branch stays local.
  const childPushes = restacked.filter((r) => r.pushed);
  if (tracking === newHead && !childPushes.length)
    return { oldHead, newHead, squashed: shas.length, pushed: false, backupRef, restacked };
  // Lease = what this clone last saw of each remote branch (empty = it must not exist yet).
  const leases = [
    `--force-with-lease=refs/heads/${branch}:${tracking ?? ''}`,
    ...childPushes.map(
      (r) =>
        `--force-with-lease=refs/heads/${r.branch}:${children.find((c) => c.branch === r.branch)!.remote}`,
    ),
  ];
  const refspecs = [
    `${newHead}:refs/heads/${branch}`,
    ...childPushes.map((r) => `${r.newHead}:refs/heads/${r.branch}`),
  ];
  try {
    await git(cwd, ['push', '--atomic', ...leases, 'origin', ...refspecs], { timeoutMs: 120_000 });
  } catch (e) {
    // All or nothing: put the local branches back as they were (same files, so only refs move).
    await undo();
    throw new CockpitHostError(
      'push_rejected',
      `The push was refused, so nothing changed: a remote branch moved since this clone last fetched it, or the remote is unreachable. Pull the branch and try again. (${(e as Error).message.slice(0, 160)})`,
      409,
    );
  }
  return { oldHead, newHead, squashed: shas.length, pushed: true, backupRef, restacked };
}

export interface CommitResult {
  sha: string;
  subject: string;
  amended: boolean;
}

/**
 * Commits every working-tree change (untracked files included) on the current branch: as a NEW commit with `message`,
 * or folded into the last commit with `amend` (its message kept). An amend is refused when HEAD is not a commit of
 * the branch's own (HEAD = the merge-base with `base`), so a base-branch commit is never rewritten.
 */
export async function commitTree(
  cwd: string,
  opts: { message?: string | undefined; amend: boolean; base: string },
): Promise<CommitResult> {
  safeRef(opts.base, 'base');
  if (!(await git(cwd, ['status', '--porcelain'])).trim()) {
    throw new CockpitHostError('clean', 'There is nothing to commit.', 409);
  }
  const message = opts.message?.trim() ?? '';
  if (!opts.amend && !message) {
    throw new CockpitHostError('validation', 'A commit message is required.', 422);
  }
  if (opts.amend) {
    const head = (await git(cwd, ['rev-parse', 'HEAD'])).trim();
    const mergeBase = (await git(cwd, ['merge-base', opts.base, 'HEAD']).catch(() => '')).trim();
    if (!mergeBase || mergeBase === head) {
      throw new CockpitHostError(
        'no_commits',
        'The branch has no commit of its own to amend: make a new commit instead.',
        409,
      );
    }
  }
  await git(cwd, ['add', '-A']);
  if (opts.amend) {
    await git(cwd, ['commit', '--no-verify', '--amend', '--no-edit']);
  } else {
    const dir = await mkdtemp(join(tmpdir(), 'cockpit-commit-'));
    try {
      const file = join(dir, 'MSG');
      await writeFile(file, `${message}\n`);
      await git(cwd, ['commit', '--no-verify', '--cleanup=strip', '-F', file]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  const [sha = '', subject = ''] = (await git(cwd, ['log', '-1', `--format=%H${FIELD}%s`]))
    .trim()
    .split(FIELD);
  return { sha, subject, amended: opts.amend };
}
