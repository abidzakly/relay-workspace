import type { InboxMr } from '@relay/shared';
import type { Verdict } from './approval';

/**
 * An MR's road from draft to merge, as five stops. Each stop is judged on its own (an approved draft shows both), and
 * `focus` is the first stop not done yet: where the MR is now.
 */
export const JOURNEY_STAGES = ['draft', 'pipeline', 'review', 'approval', 'merge'] as const;
export type JourneyStage = (typeof JOURNEY_STAGES)[number];

export type StopState = 'done' | 'active' | 'blocked' | 'todo' | 'skipped';

/** Why a stop looks the way it does: an i18n key under `mrInbox.journey.why`, plus its values. */
export type WhyKey =
  | 'isDraft'
  | 'notDraft'
  | 'noPipeline'
  | 'pipelinePassed'
  | 'pipelineFailed'
  | 'pipelineRunning'
  | 'pipelineOther'
  | 'threadsOpen'
  | 'reviewed'
  | 'notReviewed'
  | 'noReviewers'
  | 'approved'
  | 'partial'
  | 'noApprovals'
  | 'merged'
  | 'closed'
  | 'conflicts'
  | 'waitingParent'
  | 'restack'
  | 'ready'
  | 'notYet';

export interface StopWhy {
  key: WhyKey;
  values?: Record<string, string | number>;
}

export interface JourneyStop {
  stage: JourneyStage;
  state: StopState;
  why: StopWhy;
}

export interface Journey {
  stops: JourneyStop[];
  /** Index of the stop the MR is at now; `stops.length` when the journey is over (merged). */
  focus: number;
  /** The first blocked stop, if any: the one thing to fix. */
  blocker: JourneyStop | null;
  closed: boolean;
}

const RUNNING = new Set([
  'running',
  'pending',
  'created',
  'preparing',
  'waiting_for_resource',
  'scheduled',
  'manual',
]);

function pipelineStop(m: InboxMr): JourneyStop {
  const s = m.headPipeline?.status ?? null;
  if (s === null) return { stage: 'pipeline', state: 'skipped', why: { key: 'noPipeline' } };
  if (s === 'success') return { stage: 'pipeline', state: 'done', why: { key: 'pipelinePassed' } };
  if (s === 'failed')
    return { stage: 'pipeline', state: 'blocked', why: { key: 'pipelineFailed' } };
  if (RUNNING.has(s))
    return { stage: 'pipeline', state: 'active', why: { key: 'pipelineRunning', values: { s } } };
  return { stage: 'pipeline', state: 'skipped', why: { key: 'pipelineOther', values: { s } } };
}

function reviewStop(m: InboxMr): JourneyStop {
  const open = m.unresolvedCount ?? 0;
  if (open > 0)
    return {
      stage: 'review',
      state: 'blocked',
      why: { key: 'threadsOpen', values: { count: open } },
    };
  if (m.reviewers.some((r) => r.commented || r.approved) || m.approvedBy.length > 0)
    return { stage: 'review', state: 'done', why: { key: 'reviewed' } };
  if (m.reviewers.length === 0)
    return { stage: 'review', state: 'todo', why: { key: 'noReviewers' } };
  return {
    stage: 'review',
    state: 'todo',
    why: { key: 'notReviewed', values: { count: m.reviewers.length } },
  };
}

function approvalStop(v: Verdict): JourneyStop {
  const values = { approved: v.approved, total: v.total };
  if (v.kind === 'approved' || v.kind === 'merged')
    return { stage: 'approval', state: 'done', why: { key: 'approved', values } };
  if (v.kind === 'partial')
    return { stage: 'approval', state: 'active', why: { key: 'partial', values } };
  return { stage: 'approval', state: 'todo', why: { key: 'noApprovals' } };
}

function mergeStop(m: InboxMr): JourneyStop {
  if (m.state === 'merged') return { stage: 'merge', state: 'done', why: { key: 'merged' } };
  if (m.state === 'closed') return { stage: 'merge', state: 'skipped', why: { key: 'closed' } };
  if (m.hasConflicts) return { stage: 'merge', state: 'blocked', why: { key: 'conflicts' } };
  if (m.stack?.parentMoved) return { stage: 'merge', state: 'blocked', why: { key: 'restack' } };
  if (m.stack?.parentIid != null)
    return {
      stage: 'merge',
      state: 'blocked',
      why: { key: 'waitingParent', values: { iid: m.stack.parentIid } },
    };
  if (m.action.kind === 'ready_to_merge')
    return { stage: 'merge', state: 'active', why: { key: 'ready' } };
  return { stage: 'merge', state: 'todo', why: { key: 'notYet' } };
}

export function mrJourney(m: InboxMr, v: Verdict): Journey {
  const stops: JourneyStop[] = [
    m.draft
      ? { stage: 'draft', state: 'active', why: { key: 'isDraft' } }
      : { stage: 'draft', state: 'done', why: { key: 'notDraft' } },
    pipelineStop(m),
    reviewStop(m),
    approvalStop(v),
    mergeStop(m),
  ];
  const closed = m.state === 'closed';
  if (m.state === 'merged') {
    // Over: the road is all walked, whatever the cache last saw on the way.
    for (const s of stops) if (s.state !== 'skipped') s.state = 'done';
    return { stops, focus: stops.length, blocker: null, closed };
  }
  let focus = stops.findIndex((s) => s.state !== 'done' && s.state !== 'skipped');
  if (focus < 0) focus = stops.length;
  const here = stops[focus];
  if (here && here.state === 'todo' && !closed) here.state = 'active';
  return { stops, focus, blocker: stops.find((s) => s.state === 'blocked') ?? null, closed };
}
