import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { isSafeBranchName } from '@relay/shared';
import { CockpitHostError } from './host';
import { conflicts, showSide, SHOW_MAX } from './pickOps';
import { gateRestack, type RestackAnalysis } from './restackAnalyze';
import { checkedOut, isAncestor, revOrNull } from './restackOps';
import { git, guardFile } from './workspaceFs';

/**
 * Restack resolved by hand. The rebase of one stacked child onto its parent's new head (or the target branch) runs
 * in a worktree that persists between requests: `<git-common-dir>/relay-restack/<branch>`, so the user's checkout is
 * never touched and the page can be left and reopened. It stops on each conflicting commit. The user takes a side
 * or edits each file, continues, and pushes with a lease on the tip Relay read when it started.
 *
 * Before the push, `dart analyze` checks the result (`restackAnalyze.ts`): new errors refuse the push. The user fixes
 * them in the worktree with their own editor, and `commitFix` commits those edits as one extra commit.
 */

export type RestackManualOp =
  /** `oldBase` absent = resolve conflicts with the target: replay everything since the merge-base with `onto`. */
  | { action: 'start'; branch: string; onto: string; oldBase?: string | undefined }
  | { action: 'status'; branch: string }
  | { action: 'show'; branch: string; file: string }
  | { action: 'take'; branch: string; file: string; side: 'ours' | 'theirs' }
  | { action: 'save'; branch: string; file: string; content: string }
  | { action: 'resolved'; branch: string; file: string }
  | { action: 'continue'; branch: string }
  | { action: 'skip'; branch: string }
  | { action: 'abort'; branch: string }
  | { action: 'push'; branch: string }
  /** Run `dart analyze` on the rebased result. */
  | { action: 'check'; branch: string }
  /** Commit the edits made in the worktree (analyzer fixes), then check again. */
  | { action: 'commitFix'; branch: string };

export interface RestackManualState {
  /** `idle` = no restack in progress for this branch; `conflict` = stopped; `done` = rebased, not pushed yet. */
  state: 'idle' | 'conflict' | 'done' | 'pushed';
  branch: string;
  onto: string | null;
  /** The worktree, for editing in your own editor. */
  path: string | null;
  files: string[];
  /** The commit of this MR being replayed (when stopped). */
  commit: { sha: string; subject: string } | null;
  /** n of m commits. */
  step: { n: number; of: number } | null;
  /** Stopped with nothing left to commit (the conflict was resolved to what the base already has): skip it. */
  empty: boolean;
  /** The branch's tip when the restack started: the push lease. */
  tip: string | null;
  head: string | null;
  /** `done`: the worktree has uncommitted edits. */
  dirty: boolean;
  /** The last `dart analyze` of this head (null = not checked yet, or not a Flutter project). */
  analysis: RestackAnalysis | null;
  /** `show`: the sides of one file. ours = the new base, theirs = this MR's commit. */
  show?: {
    base: string | null;
    ours: string | null;
    theirs: string | null;
    working: string | null;
  };
}

interface Meta {
  branch: string;
  onto: string;
  oldBase: string;
  tip: string;
  /** The last analyzer check, for the head it ran on. */
  analysis?: { head: string; result: RestackAnalysis } | null;
}

const NO_EDITOR = { GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: 'true' };
const SHA_RE = /^[0-9a-f]{7,64}$/i;
const MARKER_RE = /^(<{7}|>{7})( |$)|^={7}$/m;

const slug = (branch: string) => branch.replace(/[^A-Za-z0-9._-]/g, '_');

async function place(
  cwd: string,
  branch: string,
): Promise<{ dir: string; wt: string; meta: string }> {
  let common = (await git(cwd, ['rev-parse', '--git-common-dir'])).trim();
  if (!isAbsolute(common)) common = join(cwd, common);
  const dir = join(common, 'relay-restack');
  return { dir, wt: join(dir, slug(branch)), meta: join(dir, `${slug(branch)}.json`) };
}

async function readMeta(file: string): Promise<Meta | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as Meta;
  } catch {
    return null;
  }
}

async function rebasing(wt: string): Promise<boolean> {
  for (const d of ['rebase-merge', 'rebase-apply']) {
    const p = (await git(wt, ['rev-parse', '--git-path', d])).trim();
    if (existsSync(isAbsolute(p) ? p : join(wt, p))) return true;
  }
  return false;
}

async function step(wt: string): Promise<{ n: number; of: number } | null> {
  const p = (await git(wt, ['rev-parse', '--git-path', 'rebase-merge'])).trim();
  const dir = isAbsolute(p) ? p : join(wt, p);
  const n = Number((await readFile(join(dir, 'msgnum'), 'utf8').catch(() => '')).trim());
  const of = Number((await readFile(join(dir, 'end'), 'utf8').catch(() => '')).trim());
  return n > 0 && of > 0 ? { n, of } : null;
}

async function state(cwd: string, branch: string): Promise<RestackManualState> {
  const { wt, meta } = await place(cwd, branch);
  const m = await readMeta(meta);
  const idle: RestackManualState = {
    state: 'idle',
    branch,
    onto: null,
    path: null,
    files: [],
    commit: null,
    step: null,
    empty: false,
    tip: null,
    head: null,
    dirty: false,
    analysis: null,
  };
  if (!m || !existsSync(wt)) return idle;
  const head = (await git(wt, ['rev-parse', 'HEAD'])).trim();
  const base = { ...idle, onto: m.onto, path: wt, tip: m.tip, head };
  if (!(await rebasing(wt))) {
    const checked = m.analysis?.head === head ? m.analysis.result : null;
    return {
      ...base,
      state: 'done',
      dirty: (await git(wt, ['status', '--porcelain'])).trim().length > 0,
      analysis: checked,
    };
  }
  const files = await conflicts(wt);
  const [sha = '', subject = ''] = (
    await git(wt, ['log', '-1', '--format=%H%x1f%s', 'REBASE_HEAD']).catch(() => '')
  )
    .trim()
    .split('\x1f');
  const staged = (await git(wt, ['diff', '--cached', '--name-only'])).trim();
  return {
    ...base,
    state: 'conflict',
    files,
    commit: sha ? { sha, subject } : null,
    step: await step(wt),
    empty: files.length === 0 && !staged,
  };
}

async function cleanup(cwd: string, branch: string): Promise<void> {
  const { wt, meta } = await place(cwd, branch);
  await git(cwd, ['worktree', 'remove', '--force', wt]).catch(() => undefined);
  await git(cwd, ['worktree', 'prune']).catch(() => undefined);
  await rm(wt, { recursive: true, force: true }).catch(() => undefined);
  await rm(meta, { force: true }).catch(() => undefined);
}

async function inWorktree(cwd: string, branch: string): Promise<string> {
  const { wt, meta } = await place(cwd, branch);
  if (!existsSync(wt) || !(await readMeta(meta))) {
    throw new CockpitHostError('no_restack', 'No restack is in progress for this branch.', 409);
  }
  return wt;
}

/** Runs `git rebase --continue|--skip` and reports where it stopped. */
async function advance(cwd: string, branch: string, how: 'continue' | 'skip') {
  const wt = await inWorktree(cwd, branch);
  if (how === 'continue' && (await conflicts(wt)).length > 0) return state(cwd, branch);
  await git(wt, ['rebase', `--${how}`], { env: NO_EDITOR, allowExit: [1, 128] });
  return state(cwd, branch);
}

/**
 * `dart analyze` of the finished rebase, against origin's `onto` as the baseline. Refuses uncommitted edits: the gate
 * checks out commits with `--force`. Stored in the meta file for this head. Null = not a Flutter project.
 */
async function check(cwd: string, branch: string): Promise<RestackAnalysis | null> {
  const now = await state(cwd, branch);
  if (now.state !== 'done' || !now.head || !now.path) {
    throw new CockpitHostError('not_done', 'The restack is not finished yet.', 409);
  }
  if (now.dirty) {
    throw new CockpitHostError(
      'ws_dirty',
      'The restack worktree has uncommitted edits: commit them first.',
      409,
    );
  }
  const { meta } = await place(cwd, branch);
  const m = (await readMeta(meta))!;
  const onto = await revOrNull(cwd, `refs/remotes/origin/${m.onto}`);
  if (!onto) throw new CockpitHostError('no_branch', `origin/${m.onto} is missing.`, 409);
  const result = await gateRestack(now.path, onto, now.head);
  await writeFile(
    meta,
    JSON.stringify({ ...m, analysis: result ? { head: now.head, result } : null } satisfies Meta),
  );
  return result;
}

export async function runRestackManualOp(
  cwd: string,
  op: RestackManualOp,
): Promise<RestackManualState> {
  if (!isSafeBranchName(op.branch)) throw new CockpitHostError('bad_ref', 'Unsafe branch.', 422);
  switch (op.action) {
    case 'start': {
      if (!isSafeBranchName(op.onto) || (op.oldBase !== undefined && !SHA_RE.test(op.oldBase))) {
        throw new CockpitHostError('bad_ref', 'Unsafe ref.', 422);
      }
      const now = await state(cwd, op.branch);
      if (now.state !== 'idle') return now;
      const { dir, wt, meta } = await place(cwd, op.branch);
      await cleanup(cwd, op.branch);
      await git(
        cwd,
        [
          'fetch',
          'origin',
          `+refs/heads/${op.onto}:refs/remotes/origin/${op.onto}`,
          `+refs/heads/${op.branch}:refs/remotes/origin/${op.branch}`,
        ],
        { timeoutMs: 120_000 },
      );
      const tip = await revOrNull(cwd, `refs/remotes/origin/${op.branch}`);
      const onto = await revOrNull(cwd, `refs/remotes/origin/${op.onto}`);
      const base = op.oldBase
        ? await revOrNull(cwd, op.oldBase)
        : tip && onto
          ? (await git(cwd, ['merge-base', onto, tip], { allowExit: [1] })).trim() || null
          : null;
      if (!tip || !onto)
        throw new CockpitHostError('no_branch', 'A branch is missing on origin.', 409);
      if (!base || !(await isAncestor(cwd, base, tip))) {
        throw new CockpitHostError(
          'child_diverged',
          op.oldBase
            ? `${op.branch} is not built on ${op.oldBase.slice(0, 8)} any more.`
            : `${op.branch} has no common history with ${op.onto}.`,
          409,
        );
      }
      await mkdir(dir, { recursive: true });
      await writeFile(
        meta,
        JSON.stringify({ branch: op.branch, onto: op.onto, oldBase: base, tip } satisfies Meta),
      );
      await git(cwd, ['worktree', 'add', '--detach', wt, tip]);
      await git(wt, ['rebase', '--no-autostash', '--onto', onto, base], {
        env: NO_EDITOR,
        allowExit: [1, 128],
      });
      return state(cwd, op.branch);
    }
    case 'status':
      return state(cwd, op.branch);
    case 'show': {
      const wt = await inWorktree(cwd, op.branch);
      const abs = await guardFile(wt, op.file, false);
      const working = await readFile(abs, 'utf8').catch(() => null);
      return {
        ...(await state(cwd, op.branch)),
        show: {
          base: await showSide(wt, 1, op.file),
          ours: await showSide(wt, 2, op.file),
          theirs: await showSide(wt, 3, op.file),
          working:
            working !== null && working.length > SHOW_MAX ? working.slice(0, SHOW_MAX) : working,
        },
      };
    }
    case 'take': {
      const wt = await inWorktree(cwd, op.branch);
      await guardFile(wt, op.file, false);
      await git(wt, ['checkout', `--${op.side}`, '--', op.file]).catch(async () => {
        // That side deleted the file: taking it removes the file.
        await git(wt, ['rm', '-q', '--', op.file]);
      });
      await git(wt, ['add', '-A', '--', op.file]);
      return state(cwd, op.branch);
    }
    case 'save': {
      const wt = await inWorktree(cwd, op.branch);
      if (MARKER_RE.test(op.content)) {
        throw new CockpitHostError(
          'markers_left',
          'The file still has conflict markers (<<<<<<<, =======, >>>>>>>): remove them first.',
          422,
        );
      }
      const abs = await guardFile(wt, op.file, false);
      await writeFile(abs, op.content, 'utf8');
      await git(wt, ['add', '--', op.file]);
      return state(cwd, op.branch);
    }
    case 'resolved': {
      // Edited in the user's own editor.
      const wt = await inWorktree(cwd, op.branch);
      const abs = await guardFile(wt, op.file, false);
      const text = await readFile(abs, 'utf8').catch(() => null);
      if (text !== null && MARKER_RE.test(text)) {
        throw new CockpitHostError(
          'markers_left',
          'The file still has conflict markers (<<<<<<<, =======, >>>>>>>): remove them first.',
          422,
        );
      }
      await git(wt, ['add', '-A', '--', op.file]);
      return state(cwd, op.branch);
    }
    case 'continue':
      return advance(cwd, op.branch, 'continue');
    case 'skip':
      return advance(cwd, op.branch, 'skip');
    case 'check':
      await check(cwd, op.branch);
      return state(cwd, op.branch);
    case 'commitFix': {
      const now = await state(cwd, op.branch);
      if (now.state !== 'done' || !now.path) {
        throw new CockpitHostError('not_done', 'The restack is not finished yet.', 409);
      }
      if (now.dirty) {
        await git(now.path, ['add', '-A']);
        await git(now.path, [
          'commit',
          '--no-verify',
          '-q',
          '-m',
          `fix: analyzer errors after restack onto ${now.onto ?? 'the parent'}`,
        ]);
      }
      await check(cwd, op.branch);
      return state(cwd, op.branch);
    }
    case 'abort': {
      const { wt } = await place(cwd, op.branch);
      if (existsSync(wt) && (await rebasing(wt))) {
        await git(wt, ['rebase', '--abort']).catch(() => undefined);
      }
      await cleanup(cwd, op.branch);
      return state(cwd, op.branch);
    }
    case 'push': {
      const now = await state(cwd, op.branch);
      if (now.state !== 'done' || !now.tip || !now.head || !now.path) {
        throw new CockpitHostError('not_done', 'The restack is not finished yet.', 409);
      }
      const { meta } = await place(cwd, op.branch);
      const m = (await readMeta(meta))!;
      const onto = await revOrNull(cwd, `refs/remotes/origin/${m.onto}`);
      if (!onto || !(await isAncestor(cwd, onto, now.head))) {
        throw new CockpitHostError('not_done', `The result is not built on origin/${m.onto}.`, 409);
      }
      // Never push code the restack broke: a passed check of this very head, or a fresh one now.
      const analysis = now.analysis ?? (await check(cwd, op.branch));
      if (analysis && !analysis.ok) {
        throw new CockpitHostError(
          'analyze_failed',
          `dart analyze found ${analysis.errors.length} error(s) after the restack, so nothing was pushed. Fix them in ${now.path}, then commit the fixes.`,
          422,
          { errors: analysis.errors },
        );
      }
      await git(cwd, ['update-ref', `refs/cockpit/pre-restack/${op.branch}`, now.tip]);
      try {
        await git(
          cwd,
          [
            'push',
            `--force-with-lease=refs/heads/${op.branch}:${now.tip}`,
            'origin',
            `${now.head}:refs/heads/${op.branch}`,
          ],
          { timeoutMs: 120_000 },
        );
      } catch (e) {
        throw new CockpitHostError(
          'push_rejected',
          `The push was refused, so nothing changed: ${op.branch} moved since the restack started, or the remote is unreachable. (${(e as Error).message.slice(0, 160)})`,
          409,
        );
      }
      if (!(await checkedOut(cwd)).has(op.branch)) {
        await git(cwd, ['update-ref', `refs/heads/${op.branch}`, now.head, now.tip], {
          allowExit: [1, 128],
        }).catch(() => undefined);
      }
      const head = now.head;
      await cleanup(cwd, op.branch);
      await git(cwd, ['fetch', 'origin', op.branch]).catch(() => undefined);
      return { ...(await state(cwd, op.branch)), state: 'pushed', head, tip: now.tip };
    }
  }
}
