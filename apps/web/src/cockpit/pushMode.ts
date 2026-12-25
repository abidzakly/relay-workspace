import type { SessionMrLink, WsStatusView } from '@relay/shared';

/**
 * What the push button does for a workspace's branch:
 * - `none`: nothing to push.
 * - `new`: the branch is not on the remote yet.
 * - `push`: a fast-forward push.
 * - `force`: the local branch was rewritten (a rebase, a restack), so a plain push would be refused. It pushes with
 *   `--force-with-lease`: on a restack session's lease tip when there is one, else on the remote-tracking ref.
 */
export type PushPlan =
  | { mode: 'none' }
  | { mode: 'new' | 'push' | 'force'; command: string; ahead: number; behind: number };

/** POSIX single quotes: branch names may hold `{`, `$` or other characters the shell would read. */
export const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export function pushPlan(st: WsStatusView | undefined, mr?: SessionMrLink | null): PushPlan {
  if (!st?.branch) return { mode: 'none' };
  const b = st.branch;
  if (st.upstream === null) {
    return { mode: 'new', command: 'git push -u origin HEAD', ahead: st.ahead, behind: 0 };
  }
  const lease = mr?.restackLease?.branch === b ? mr.restackLease.tip : null;
  // A restack session knows its branch was rewritten even before a fetch shows it behind.
  const diverged = st.ahead > 0 && st.behind > 0;
  if (st.ahead > 0 && (diverged || lease)) {
    const ref = shellQuote(`refs/heads/${b}`);
    const command = lease
      ? `git push --force-with-lease=${ref}:${lease} origin HEAD:${ref}`
      : `git push --force-with-lease=${ref} origin HEAD:${ref}`;
    return { mode: 'force', command, ahead: st.ahead, behind: st.behind };
  }
  if (st.ahead > 0) {
    return { mode: 'push', command: 'git push -u origin HEAD', ahead: st.ahead, behind: st.behind };
  }
  return { mode: 'none' };
}

/**
 * What the MR push card offers. Like `pushPlan`, but it force pushes only a branch the session rewrote: one with its
 * restack lease. A branch that diverged without one is `stale`: GitLab has commits the local branch lacks (someone
 * pushed, or the local copy is old), so a force push would drop them. The agent syncs it first instead.
 */
export type MrPushPlan = PushPlan | { mode: 'stale'; ahead: number; behind: number };

export function mrPushPlan(st: WsStatusView | undefined, mr: SessionMrLink): MrPushPlan {
  const plan = pushPlan(st, mr);
  const leased = !!st?.branch && mr.restackLease?.branch === st.branch;
  if (plan.mode === 'force' && !leased) {
    return { mode: 'stale', ahead: plan.ahead, behind: plan.behind };
  }
  return plan;
}

/** A lease push that git refused because the remote moved: nothing was overwritten. */
export const leaseRefused = (output: string) =>
  /stale info|\(fetch first\)|non-fast-forward|\[rejected\]/i.test(output);
