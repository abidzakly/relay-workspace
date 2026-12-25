import type { InboxMr } from '@relay/shared';
import { approvalVerdict, type Verdict } from './approval';
import { mrJourney, type Journey } from './journey';

/** What an MR waits for. One lane each; the Lanes board, the pulse numbers and the lane filter all use this. */
export const LANES = ['needsYou', 'blocked', 'awaiting', 'ready', 'author', 'done'] as const;
export type Lane = (typeof LANES)[number];

/** The waiting lanes (everything but `done`): what the pulse counts and the URL can filter on. */
export const OPEN_LANES = ['needsYou', 'blocked', 'awaiting', 'ready', 'author'] as const;
export type OpenLane = (typeof OPEN_LANES)[number];

export function laneOf(m: InboxMr, v: Verdict, j: Journey): Lane {
  if (m.state === 'merged' || m.state === 'closed') return 'done';
  if (m.action.yours) return 'needsYou';
  if (j.blocker) return 'blocked';
  if (v.kind === 'approved') return 'ready';
  if (m.draft || m.timing.waitingOn.kind === 'draft' || m.timing.waitingOn.kind === 'approved')
    return 'author';
  return 'awaiting';
}

/** `laneOf` from scratch, for callers without the verdict and journey at hand. */
export function laneOfMr(m: InboxMr, me: readonly string[]): Lane {
  const v = approvalVerdict(m, me);
  return laneOf(m, v, mrJourney(m, v));
}
