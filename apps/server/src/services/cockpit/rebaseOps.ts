import { CockpitHostError } from './host';
import { git } from './workspaceFs';

/**
 * Moves the checked-out branch onto `origin/<parent>`: a card was started before this branch's session, and its work
 * is now on origin. Only for a session that is still planning, so the tree is normally clean and the branch has few
 * or no commits of its own. Refuses a dirty tree; on a conflict the rebase is aborted and nothing changes.
 */

export type RebaseResult =
  { ok: true; head: string } | { ok: false; conflicts: string[]; message: string };

const NO_EDITOR = { GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: 'true' };
/** Same rule as a Notion Branch formula: no leading dash, no `..`, no spaces. */
const BRANCH_RE = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,255}$/;

export const isRebaseBranch = (branch: string): boolean => BRANCH_RE.test(branch);

export async function rebaseOntoOrigin(cwd: string, parent: string): Promise<RebaseResult> {
  if (!isRebaseBranch(parent)) {
    throw new CockpitHostError('validation', 'Not a branch name.', 422);
  }
  const onto = `origin/${parent}`;
  await git(cwd, ['fetch', 'origin', parent]);
  const branch = (await git(cwd, ['branch', '--show-current'])).trim();
  if (!branch) throw new CockpitHostError('detached_head', 'No branch is checked out.', 409);
  const dirty = (await git(cwd, ['status', '--porcelain', '--untracked-files=no'])).trim();
  if (dirty) {
    throw new CockpitHostError(
      'ws_dirty',
      'The session has uncommitted changes, so its branch was not rebased.',
      409,
    );
  }
  const out = await git(cwd, ['rebase', '--no-autostash', onto], {
    env: NO_EDITOR,
    allowExit: [1, 128],
  });
  const rebasing = (
    await git(cwd, ['rev-parse', '-q', '--verify', 'REBASE_HEAD'], { allowExit: [1] })
  ).trim();
  if (rebasing) {
    const unmerged = (await git(cwd, ['diff', '--name-only', '--diff-filter=U'])).trim();
    await git(cwd, ['rebase', '--abort']).catch(() => undefined);
    return {
      ok: false,
      conflicts: unmerged ? unmerged.split('\n') : [],
      message: `Rebasing ${branch} onto ${onto} hit a conflict, so it was undone.`,
    };
  }
  const ontoSha = (await git(cwd, ['rev-parse', onto])).trim();
  const merged = (await git(cwd, ['merge-base', onto, 'HEAD'])).trim() === ontoSha;
  if (!merged) {
    return {
      ok: false,
      conflicts: [],
      message: `git rebase did not move ${branch} onto ${onto}: ${out.trim().split('\n')[0] ?? ''}`,
    };
  }
  return { ok: true, head: (await git(cwd, ['rev-parse', 'HEAD'])).trim() };
}
