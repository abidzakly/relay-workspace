import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BranchFiles, BranchFilesCheck, TurnCheckpoint } from '@relay/shared';
import { CockpitHostError } from './host';
import { git, snapshotTree } from './workspaceFs';

/**
 * The working copy at a point of a conversation, for prompt edits (`promptBranches.ts`). Every prompt to a workspace
 * agent is preceded by a checkpoint (`refs/cockpit/<ws>/<n>`, tracked and new files, gitignored ones left out) and
 * the commit checked out then. Going back to that point can bring the files back, and move the branch back too.
 */

const REF_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const SHA_RE = /^[0-9a-f]{40,64}$/;

const ok = (p: Promise<unknown>): Promise<boolean> =>
  p.then(
    () => true,
    () => false,
  );

/** The commit checked out, or null (no commit yet). */
export async function headOf(cwd: string): Promise<string | null> {
  const out = (await git(cwd, ['rev-parse', '--verify', '-q', 'HEAD'], { allowExit: [1] })).trim();
  return SHA_RE.test(out) ? out : null;
}

async function checkpointTree(cwd: string, wsId: string, n: number): Promise<string | null> {
  if (!REF_RE.test(wsId) || !Number.isInteger(n) || n < 1) return null;
  const out = (
    await git(cwd, ['rev-parse', '--verify', '-q', `refs/cockpit/${wsId}/${n}^{tree}`], {
      allowExit: [1],
    })
  ).trim();
  return SHA_RE.test(out) ? out : null;
}

const commitExists = (cwd: string, sha: string): Promise<boolean> =>
  SHA_RE.test(sha) ? ok(git(cwd, ['cat-file', '-e', `${sha}^{commit}`])) : Promise.resolve(false);

const count = async (cwd: string, range: string): Promise<number> =>
  Number((await git(cwd, ['rev-list', '--count', range])).trim()) || 0;

/** The checked-out branch name; null when detached. */
async function branchOf(cwd: string): Promise<string | null> {
  const out = (
    await git(cwd, ['symbolic-ref', '--short', '-q', 'HEAD'], { allowExit: [1] })
  ).trim();
  return out || null;
}

/** The repo's default branch (`origin/HEAD`), else main/master. */
async function isDefaultBranch(cwd: string, branch: string): Promise<boolean> {
  const remote = (
    await git(cwd, ['symbolic-ref', '--short', '-q', 'refs/remotes/origin/HEAD'], {
      allowExit: [1, 128],
    }).catch(() => '')
  ).trim();
  const def = remote.startsWith('origin/') ? remote.slice('origin/'.length) : null;
  return def ? branch === def : branch === 'main' || branch === 'master';
}

/** How the working copy compares with a checkpoint: what the files dialog offers. */
export async function checkFiles(
  cwd: string,
  wsId: string,
  cp: TurnCheckpoint | null,
): Promise<BranchFilesCheck> {
  const none: BranchFilesCheck = {
    available: false,
    dirty: false,
    dropped: 0,
    restored: 0,
    pushed: false,
    canReset: false,
    branch: null,
  };
  if (!cp) return none;
  const tree = await checkpointTree(cwd, wsId, cp.n).catch(() => null);
  if (!tree) return none;
  const [now, head, branch] = await Promise.all([snapshotTree(cwd), headOf(cwd), branchOf(cwd)]);
  const out: BranchFilesCheck = { ...none, available: true, dirty: now !== tree, branch };
  if (!cp.head || !head || cp.head === head || !(await commitExists(cwd, cp.head))) return out;
  out.dropped = await count(cwd, `${cp.head}..${head}`);
  out.restored = await count(cwd, `${head}..${cp.head}`);
  out.canReset = !!branch && !(await isDefaultBranch(cwd, branch));
  if (out.dropped > 0) {
    const upstream = (
      await git(cwd, ['rev-parse', '--verify', '-q', '@{upstream}'], { allowExit: [1, 128] }).catch(
        () => '',
      )
    ).trim();
    const oldest = (await git(cwd, ['rev-list', '--reverse', `${cp.head}..${head}`]))
      .split('\n')
      .find(Boolean);
    if (SHA_RE.test(upstream) && oldest) {
      out.pushed = await ok(git(cwd, ['merge-base', '--is-ancestor', oldest, upstream]));
    }
  }
  return out;
}

/**
 * Brings the working copy back to a checkpoint. `restore`: the files only (commits stay; the difference shows as
 * uncommitted changes). `reset`: the branch moves to the commit checked out then (`reset --hard`), then the files.
 */
export async function applyFiles(
  cwd: string,
  wsId: string,
  cp: TurnCheckpoint | null,
  mode: Exclude<BranchFiles, 'keep'>,
): Promise<void> {
  const check = await checkFiles(cwd, wsId, cp);
  if (!cp || !check.available) {
    throw new CockpitHostError(
      'snapshot_missing',
      'The files of that point are no longer kept, so they cannot be brought back.',
      409,
    );
  }
  if (mode === 'reset' && cp.head && check.branch) {
    if (!check.canReset && (check.dropped > 0 || check.restored > 0)) {
      throw new CockpitHostError(
        'reset_refused',
        `Relay does not move ${check.branch} back. Keep the commits and restore the files instead.`,
        409,
      );
    }
    if (check.canReset) await git(cwd, ['reset', '--hard', '-q', cp.head]);
  }
  await restoreTree(cwd, (await checkpointTree(cwd, wsId, cp.n))!);
}

/** Writes `tree` into the working copy: its files back, files it does not have removed (gitignored ones untouched). */
async function restoreTree(cwd: string, tree: string): Promise<void> {
  const top = (await git(cwd, ['rev-parse', '--show-toplevel'])).trim();
  const now = await snapshotTree(top);
  if (now === tree) return;
  // Files there now that the checkpoint does not have.
  const extra = (
    await git(top, [
      'diff-tree',
      '-r',
      '-z',
      '--no-renames',
      '--name-only',
      '--diff-filter=A',
      tree,
      now,
    ])
  )
    .split('\0')
    .filter(Boolean);
  for (const rel of extra) {
    if (rel.split('/').includes('..')) continue;
    await rm(join(top, rel), { force: true });
  }
  const dir = await mkdtemp(join(tmpdir(), 'cockpit-restore-'));
  const env = { GIT_INDEX_FILE: join(dir, 'index') };
  try {
    await git(top, ['read-tree', tree], { env });
    await git(top, ['checkout-index', '-a', '-f', '-q'], { env });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  // The real index still describes the old files: refresh it so `git status` reads true.
  await git(top, ['update-index', '-q', '--refresh'], { allowExit: [1] }).catch(() => undefined);
}
