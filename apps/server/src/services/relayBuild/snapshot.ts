import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/**
 * What a Relay build (or the running host agent) was made from: the commit, plus every file the working tree had
 * changed or added on top of it, by blob hash. `scripts/build.mjs`'s `buildInfo()` writes the same shape into
 * `dist/build-info.json`; keep the two in step.
 */
export interface SourceSnapshot {
  commit: string | null;
  branch: string | null;
  /** Repo-relative path → git blob hash of the working-tree file. Deleted files are left out. */
  dirty: Record<string, string>;
}

async function git(root: string, args: string[], input?: string): Promise<string> {
  const p = run('git', ['-c', 'core.fileMode=false', '-C', root, ...args], {
    maxBuffer: 64 * 1024 * 1024,
    timeout: 30_000,
  });
  if (input !== undefined) {
    p.child.stdin?.end(input);
  }
  return (await p).stdout;
}

/** Paths `git status` reports as modified, added or untracked (renames: the new path). Deletions are skipped. */
export function parsePorcelainZ(out: string): string[] {
  const parts = out.split('\0');
  const paths: string[] = [];
  for (let k = 0; k < parts.length; k++) {
    const e = parts[k]!;
    if (e.length < 4) continue;
    const xy = e.slice(0, 2);
    const path = e.slice(3);
    if (xy[0] === 'R' || xy[0] === 'C') k++; // the next entry is the old path
    if (xy.includes('D')) continue;
    paths.push(path);
  }
  return paths;
}

export async function takeSnapshot(root: string): Promise<SourceSnapshot> {
  const commit = (await git(root, ['rev-parse', 'HEAD'])).trim() || null;
  const branch = (await git(root, ['branch', '--show-current']).catch(() => '')).trim() || null;
  const status = await git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  const paths = parsePorcelainZ(status);
  const dirty: Record<string, string> = {};
  if (paths.length > 0) {
    const hashes = (await git(root, ['hash-object', '--stdin-paths'], `${paths.join('\n')}\n`))
      .trim()
      .split('\n');
    paths.forEach((p, k) => {
      if (hashes[k]) dirty[p] = hashes[k];
    });
  }
  return { commit, branch, dirty };
}

async function tree(root: string, commit: string): Promise<Map<string, string>> {
  const out = await git(root, ['ls-tree', '-r', '-z', '--full-tree', commit]);
  const m = new Map<string, string>();
  for (const e of out.split('\0')) {
    const tab = e.indexOf('\t');
    if (tab < 0) continue;
    const [, , sha] = e.slice(0, tab).split(' ');
    if (sha) m.set(e.slice(tab + 1), sha);
  }
  return m;
}

/** Does this commit exist in the repo? (A build from a commit that was never fetched here cannot be compared.) */
async function hasCommit(root: string, commit: string): Promise<boolean> {
  return git(root, ['cat-file', '-e', `${commit}^{commit}`]).then(
    () => true,
    () => false,
  );
}

/**
 * The paths whose content differs between two snapshots of the same repo: each side's file is its dirty blob, else
 * the blob in its commit. Null when `from` cannot be compared (no commit, or one this repo does not have).
 */
export async function changedPaths(
  root: string,
  from: SourceSnapshot,
  to: SourceSnapshot,
): Promise<string[] | null> {
  if (!from.commit || !to.commit || !(await hasCommit(root, from.commit))) return null;
  const [a, b] = await Promise.all([tree(root, from.commit), tree(root, to.commit)]);
  const keys = new Set([
    ...a.keys(),
    ...b.keys(),
    ...Object.keys(from.dirty),
    ...Object.keys(to.dirty),
  ]);
  const out: string[] = [];
  for (const p of keys) {
    const x = from.dirty[p] ?? a.get(p) ?? null;
    const y = to.dirty[p] ?? b.get(p) ?? null;
    if (x !== y) out.push(p);
  }
  return out.sort();
}

/** `git log` subjects of the commits `to` has and `from` lacks (newest first), at most `max`. */
export async function newCommits(
  root: string,
  from: string,
  to: string,
  max = 30,
): Promise<{ sha: string; subject: string }[]> {
  const out = await git(root, [
    'log',
    `--max-count=${max}`,
    '--format=%h%x09%s',
    `${from}..${to}`,
  ]).catch(() => '');
  return out
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const tab = l.indexOf('\t');
      return { sha: l.slice(0, tab), subject: l.slice(tab + 1) };
    });
}

export async function countCommits(root: string, from: string, to: string): Promise<number> {
  const out = await git(root, ['rev-list', '--count', `${from}..${to}`]).catch(() => '0');
  return Number(out.trim()) || 0;
}

export async function repoRoot(cwd: string): Promise<string | null> {
  return run('git', ['-C', cwd, 'rev-parse', '--show-toplevel']).then(
    (r) => r.stdout.trim() || null,
    () => null,
  );
}
