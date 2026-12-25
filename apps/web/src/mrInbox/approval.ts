import { isMyUser, type InboxMr } from '@relay/shared';

/**
 * Where an MR stands on approval, in one word the list can colour and say out loud.
 * - `approved`: every reviewer approved (or, with no reviewer list, someone approved; or the timing says so).
 * - `partial`: some approvals, not all.
 * - `none`: reviewers are set, nobody approved yet.
 * - `no_reviewers`: nobody was asked and nobody approved.
 * - `merged` / `closed`: the question is over.
 */
export type VerdictKind = 'approved' | 'partial' | 'none' | 'no_reviewers' | 'merged' | 'closed';

export interface Verdict {
  kind: VerdictKind;
  /** Approvals counted (reviewers who approved, plus approvers outside the reviewer list). */
  approved: number;
  /** What "all" means: the reviewer count, or the approvals when there is no reviewer list. */
  total: number;
  /** I approved it. */
  mine: boolean;
}

export function approvalVerdict(m: InboxMr, me: readonly string[]): Verdict {
  const reviewers = m.reviewers;
  const fromReviewers = reviewers.filter((r) => r.approved).length;
  const outside = m.approvedBy.filter(
    (u) => !reviewers.some((r) => r.username.toLowerCase() === u.toLowerCase()),
  ).length;
  const approved = fromReviewers + outside;
  const total = Math.max(reviewers.length + outside, approved);
  const mine =
    m.approvedBy.some((u) => isMyUser(u, me)) ||
    reviewers.some((r) => r.approved && isMyUser(r.username, me));
  const base = { approved, total, mine };
  if (m.state === 'merged') return { kind: 'merged', ...base };
  if (m.state === 'closed') return { kind: 'closed', ...base };
  const all =
    (reviewers.length > 0 && fromReviewers === reviewers.length) ||
    (reviewers.length === 0 && approved > 0) ||
    m.timing.waitingOn.kind === 'approved';
  if (all) return { kind: 'approved', ...base };
  if (approved > 0) return { kind: 'partial', ...base };
  if (reviewers.length > 0) return { kind: 'none', ...base };
  return { kind: 'no_reviewers', ...base };
}

/** Text colour token per verdict (paired with words, never colour alone). */
export const VERDICT_TONE: Record<VerdictKind, string> = {
  approved: 'text-success',
  partial: 'text-warning',
  none: 'text-muted-foreground',
  no_reviewers: 'text-muted-foreground',
  merged: 'text-plum-ink',
  closed: 'text-muted-foreground',
};

/** CSS colour per verdict, for rings, spines and glows. */
export const VERDICT_COLOR: Record<VerdictKind, string> = {
  approved: 'var(--success)',
  partial: 'var(--warning)',
  none: 'var(--muted-foreground)',
  no_reviewers: 'var(--border)',
  merged: 'var(--plum)',
  closed: 'var(--border)',
};
