import type { InboxMr } from '@relay/shared';
import { OPEN_LANES, laneOfMr, type OpenLane } from '@/mrInbox/lanes';

/**
 * MR Inbox client-side filters. The server filters repo / state / reviewer; these run over what it returned, so they
 * cost no request. All live in the URL (shareable, Back works). Defaults are left out of the URL.
 */

export const INBOX_TABS = ['review', 'mine', 'all'] as const;
export type InboxTab = (typeof INBOX_TABS)[number];
export const PIPELINE_FILTERS = ['success', 'failed', 'running', 'none'] as const;
export type PipelineFilter = (typeof PIPELINE_FILTERS)[number];
export const DRAFT_FILTERS = ['only', 'hide'] as const;
export type DraftFilter = (typeof DRAFT_FILTERS)[number];
export const STALE_FILTERS = ['3', '7', '14'] as const;
export type StaleFilter = (typeof STALE_FILTERS)[number];
export const INBOX_SORTS = ['priority', 'updated', 'newest', 'oldest'] as const;
export type InboxSort = (typeof INBOX_SORTS)[number];

export interface LocalFilters {
  tab: InboxTab;
  needsMe: boolean;
  unresolved: boolean;
  /** What the MR waits for (`mrInbox/lanes.ts`): the pulse numbers set it. */
  lane: OpenLane | '';
  author: string;
  pipeline: PipelineFilter | '';
  labels: string[];
  draft: DraftFilter | '';
  stale: StaleFilter | '';
  sort: InboxSort;
}

const pick = <T extends string>(list: readonly T[], v: string | null): T | '' =>
  v !== null && (list as readonly string[]).includes(v) ? (v as T) : '';

export function readLocalFilters(p: URLSearchParams): LocalFilters {
  return {
    tab: pick(INBOX_TABS, p.get('tab')) || 'mine',
    needsMe: p.get('me') === '1',
    unresolved: p.get('unres') === '1',
    lane: pick(OPEN_LANES, p.get('lane')),
    author: p.get('author') ?? '',
    pipeline: pick(PIPELINE_FILTERS, p.get('pipe')),
    labels: (p.get('labels') ?? '').split(',').filter(Boolean),
    draft: pick(DRAFT_FILTERS, p.get('draft')),
    stale: pick(STALE_FILTERS, p.get('stale')),
    sort: pick(INBOX_SORTS, p.get('sort')) || 'priority',
  };
}

/** URL param name → value for each local filter (empty = default, dropped from the URL). */
export function localParams(f: Partial<LocalFilters>): Record<string, string> {
  const out: Record<string, string> = {};
  if (f.tab !== undefined) out.tab = f.tab === 'mine' ? '' : f.tab;
  if (f.needsMe !== undefined) out.me = f.needsMe ? '1' : '';
  if (f.unresolved !== undefined) out.unres = f.unresolved ? '1' : '';
  if (f.lane !== undefined) out.lane = f.lane;
  if (f.author !== undefined) out.author = f.author;
  if (f.pipeline !== undefined) out.pipe = f.pipeline;
  if (f.labels !== undefined) out.labels = f.labels.join(',');
  if (f.draft !== undefined) out.draft = f.draft;
  if (f.stale !== undefined) out.stale = f.stale;
  if (f.sort !== undefined) out.sort = f.sort === 'priority' ? '' : f.sort;
  return out;
}

/** Any filter in the "More filters" row is set (it then starts open). */
export const moreFiltersSet = (f: LocalFilters): boolean =>
  !!(f.author || f.pipeline || f.labels.length || f.draft || f.stale);

export const anyLocalFilter = (f: LocalFilters): boolean =>
  f.tab !== 'mine' ||
  f.needsMe ||
  f.unresolved ||
  !!f.lane ||
  f.sort !== 'priority' ||
  moreFiltersSet(f);

const RUNNING = new Set([
  'running',
  'pending',
  'created',
  'preparing',
  'waiting_for_resource',
  'scheduled',
]);
const DAY = 86_400_000;

/** Last sign of life: a comment, an update, or creation. */
export const lastActivity = (m: InboxMr): number =>
  Math.max(m.createdAt, m.updatedAt ?? 0, m.lastNoteAt ?? 0);

/** Waiting on my review: GitLab names me a reviewer, or the configured-reviewer rule says it is my review. */
export const inReviewTab = (m: InboxMr): boolean =>
  !!m.reviewRequested || m.action.kind === 'review_requested';

export function inTab(m: InboxMr, tab: InboxTab): boolean {
  if (tab === 'all') return true;
  if (tab === 'review') return inReviewTab(m);
  return m.mine;
}

/** Everything except the tab (the tab counts are taken over this). `me`: my usernames, for the lane filter. */
export function matchesLocal(
  m: InboxMr,
  f: LocalFilters,
  now: number,
  me: readonly string[] = [],
): boolean {
  if (f.needsMe && !m.action.yours) return false;
  if (f.unresolved && !(m.unresolvedCount ?? 0)) return false;
  if (f.lane && laneOfMr(m, me) !== f.lane) return false;
  if (f.author && m.author?.toLowerCase() !== f.author.toLowerCase()) return false;
  if (f.pipeline) {
    const s = m.headPipeline?.status ?? null;
    if (
      f.pipeline === 'none'
        ? s !== null
        : f.pipeline === 'running'
          ? !s || !RUNNING.has(s)
          : s !== f.pipeline
    )
      return false;
  }
  if (f.labels.length && !f.labels.every((l) => m.labels?.includes(l))) return false;
  if (f.draft === 'only' && !m.draft) return false;
  if (f.draft === 'hide' && m.draft) return false;
  if (f.stale && now - lastActivity(m) < Number(f.stale) * DAY) return false;
  return true;
}

/** `priority` keeps the server's order ("needs you" first, then oldest waiting). */
export function sortInbox(items: readonly InboxMr[], sort: InboxSort): InboxMr[] {
  const out = [...items];
  if (sort === 'updated') out.sort((a, b) => lastActivity(b) - lastActivity(a));
  else if (sort === 'newest') out.sort((a, b) => b.createdAt - a.createdAt);
  else if (sort === 'oldest') out.sort((a, b) => a.createdAt - b.createdAt);
  return out;
}
