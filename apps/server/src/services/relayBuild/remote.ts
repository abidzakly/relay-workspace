import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/**
 * "Update Relay": what the checkout's upstream (`origin/main`, usually) has that the checkout lacks. The host agent
 * fetches it now and then, so a new merge on GitHub shows in Relay without a manual `git pull`, and the rebuild job
 * fast-forwards the checkout before it builds.
 */

/** Why the checkout cannot fast-forward to its upstream. */
export type PullBlock = 'diverged' | 'dirty';

export interface RemoteState {
  /** The upstream ref, e.g. `origin/main`. */
  upstream: string;
  /** Commits the upstream has that HEAD lacks, and the reverse. */
  behind: number;
  ahead: number;
  /** The upstream's new commits (newest first, at most 30). */
  commits: { sha: string; subject: string }[];
  /** Paths the fast-forward would change. */
  changed: string[];
  /** Set when a fast-forward is not possible (local commits, or local edits to files it would change). */
  blocked: PullBlock | null;
  /** The newest release tag the upstream reaches (`v0.19.0`), or null when it has none. */
  tag: string | null;
  /** The last fetch, and why it failed (offline, no access). */
  fetchedAt: string | null;
  fetchError: string | null;
}

const FETCH_EVERY_MS = 5 * 60_000;
const FETCH_FRESH_MS = 30_000;
const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };

async function git(root: string, args: string[], timeout = 30_000): Promise<string> {
  const r = await run('git', ['-C', root, ...args], {
    maxBuffer: 16 * 1024 * 1024,
    timeout,
    env: GIT_ENV,
  });
  return r.stdout;
}

/** `origin/main` and `origin` for the checked-out branch; null when detached or it tracks nothing. */
export async function upstreamOf(root: string): Promise<{ ref: string; remote: string } | null> {
  const branch = (await git(root, ['branch', '--show-current']).catch(() => '')).trim();
  if (!branch) return null;
  const ref = (
    await git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']).catch(
      () => '',
    )
  ).trim();
  const remote = (await git(root, ['config', `branch.${branch}.remote`]).catch(() => '')).trim();
  if (!ref || !remote || remote === '.') return null;
  return { ref, remote };
}

/**
 * The release tag a version label names: `v0.19.0-3-gabc1234` and `v0.19.0` → `v0.19.0`. A bare commit (what
 * `git describe --always` prints with no tag in reach) → null. Pure.
 */
export function tagOf(version: string | null | undefined): string | null {
  const v = (version ?? '').trim();
  if (!v || /^[0-9a-f]{7,40}$/.test(v)) return null;
  return v.replace(/-\d+-g[0-9a-f]+$/, '');
}

/** The newest tag reachable from `ref` (`git describe --tags --abbrev=0`), or null when none is. */
export async function releaseTag(root: string, ref: string): Promise<string | null> {
  const out = await git(root, ['describe', '--tags', '--abbrev=0', ref]).catch(() => '');
  return out.trim() || null;
}

/** Pure: can `HEAD` fast-forward, given the counts and the paths the working tree has changed? */
export function pullBlock(ahead: number, changed: string[], dirty: string[]): PullBlock | null {
  if (ahead > 0) return 'diverged';
  const local = new Set(dirty);
  return changed.some((p) => local.has(p)) ? 'dirty' : null;
}

/** Fetches each checkout's upstream at most every few minutes, and says how far behind it the checkout is. */
export class RemoteWatch {
  private readonly fetched = new Map<string, { at: number; error: string | null }>();
  private readonly inflight = new Map<string, Promise<void>>();

  /** Fetches the upstream's remote. `fresh`: unless it ran in the last half minute; else every few minutes. */
  fetch(root: string, fresh: boolean): Promise<void> {
    const last = this.fetched.get(root);
    const age = last ? Date.now() - last.at : Infinity;
    if (age < (fresh ? FETCH_FRESH_MS : FETCH_EVERY_MS)) return Promise.resolve();
    let p = this.inflight.get(root);
    if (!p) {
      p = (async () => {
        let error: string | null = null;
        try {
          const up = await upstreamOf(root);
          // Tags too: a build's version label is `git describe --tags`, and a release is tagged after its merge.
          if (up) await git(root, ['fetch', '--quiet', '--tags', up.remote], 90_000);
        } catch (e) {
          error = ((e as { stderr?: string }).stderr || (e as Error).message)
            .trim()
            .split('\n')[0]!
            .slice(0, 300);
        }
        this.fetched.set(root, { at: Date.now(), error });
      })().finally(() => this.inflight.delete(root));
      this.inflight.set(root, p);
    }
    return p;
  }

  /** The checkout against its upstream, as of the last fetch. Null when it tracks no upstream. */
  async state(root: string, dirty: string[]): Promise<RemoteState | null> {
    const up = await upstreamOf(root);
    if (!up) return null;
    const counts = (
      await git(root, ['rev-list', '--left-right', '--count', `HEAD...${up.ref}`]).catch(() => '')
    )
      .trim()
      .split(/\s+/);
    const ahead = Number(counts[0]) || 0;
    const behind = Number(counts[1]) || 0;
    let commits: RemoteState['commits'] = [];
    let changed: string[] = [];
    if (behind > 0) {
      const log = await git(root, [
        'log',
        '--max-count=30',
        '--format=%h%x09%s',
        `HEAD..${up.ref}`,
      ]);
      commits = log
        .split('\n')
        .filter(Boolean)
        .map((l) => {
          const tab = l.indexOf('\t');
          return { sha: l.slice(0, tab), subject: l.slice(tab + 1) };
        });
      const diff = await git(root, ['diff', '--name-only', '-z', `HEAD...${up.ref}`]);
      changed = diff.split('\0').filter(Boolean);
    }
    const f = this.fetched.get(root);
    const tag = await releaseTag(root, up.ref);
    return {
      upstream: up.ref,
      behind,
      ahead,
      commits,
      changed,
      blocked: behind > 0 ? pullBlock(ahead, changed, dirty) : null,
      tag,
      fetchedAt: f ? new Date(f.at).toISOString() : null,
      fetchError: f?.error ?? null,
    };
  }
}
