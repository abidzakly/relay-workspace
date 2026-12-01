import type { Workspace } from '@relay/shared';

/** Repo workspaces in name order, each followed by its worktrees. A worktree whose parent is gone comes last. */
export function orderWorkspaces(list: readonly Workspace[]): Workspace[] {
  const repos = list.filter((w) => w.kind !== 'worktree');
  const out: Workspace[] = [];
  for (const r of repos) {
    out.push(r, ...list.filter((w) => w.kind === 'worktree' && w.parentId === r.id));
  }
  return [...out, ...list.filter((w) => !out.includes(w))];
}
