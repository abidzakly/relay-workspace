import { compareByShip, shipStatus, type CockpitSession } from '@relay/shared';
import { helperState, type HelperFields } from './Helper';

/**
 * Search, filter and sort for the Cockpit's session lists (chats and workspace sessions) and the agent bubble. Pure, so
 * each filter and each order is tested on its own; the lists only render what `applyQuery` keeps.
 */

export const SORT_KEYS = ['ship', 'recent', 'name', 'created'] as const;
export type SortKey = (typeof SORT_KEYS)[number];

/** `auto`: the groups (Pinned, projects, workspaces) stay, and a search shows one flat list. `groups`: they always stay. */
export const GROUPINGS = ['auto', 'groups'] as const;
export type Grouping = (typeof GROUPINGS)[number];

export const STATUS_FILTERS = ['needs-you', 'working', 'done', 'idle', 'stopped'] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

export const SHIP_FILTERS = ['notMerged', 'needsYou', 'done'] as const;
export type ShipFilter = (typeof SHIP_FILTERS)[number];

export interface ListQuery {
  text: string;
  status: StatusFilter[];
  ship: ShipFilter[];
  /** Session kinds (`claude`, `codex`, `shell`…). */
  kind: string[];
  /** Where it lives: `p:<project id>`, `p:none` (a chat in no project), `w:<workspace id>`. */
  place: string[];
  sort: SortKey;
  grouping: Grouping;
  /** Also look in what was written (the server's search), slower. */
  messages: boolean;
}

export const DEFAULT_QUERY: ListQuery = {
  text: '',
  status: [],
  ship: [],
  kind: [],
  place: [],
  sort: 'ship',
  grouping: 'auto',
  messages: false,
};

type QuerySession = HelperFields &
  Pick<CockpitSession, 'id' | 'kind' | 'workspaceId' | 'chat' | 'ship' | 'startedAt'> &
  Parameters<typeof shipStatus>[0] &
  Parameters<typeof compareByShip>[0];

/** A session's status as the filter sees it: an ended or paused one is "stopped", a starting one "working". */
export function statusOf(s: QuerySession): StatusFilter {
  if (s.state === 'exited') return 'stopped';
  const h = helperState(s);
  if (h === 'needs-you' || h === 'done') return h;
  if (h === 'working' || h === 'start') return 'working';
  return 'idle';
}

/** The PR filter that was the "PR" switch: a chat whose work is not merged or not shipped yet. */
export function isNotMerged(s: QuerySession): boolean {
  const st = shipStatus(s);
  return (
    st === 'unmerged' || st === 'unshipped' || (st === 'needs-you' && Boolean(s.ship?.prs?.length))
  );
}

function shipMatches(s: QuerySession, f: ShipFilter): boolean {
  switch (f) {
    case 'notMerged':
      return isNotMerged(s);
    case 'needsYou':
      return shipStatus(s) === 'needs-you';
    case 'done':
      return shipStatus(s) === 'done';
  }
}

/** Where the session lives, as a `place` value. */
export function placeOf(s: QuerySession): string {
  if (s.chat) return s.chat.projectId ? `p:${s.chat.projectId}` : 'p:none';
  return `w:${s.workspaceId}`;
}

export interface MatchContext {
  /** The name the list shows. */
  label: string;
  /** Its project's or workspace's name, searched too. */
  placeName?: string | null;
  /** Sessions the message search found. */
  hits?: ReadonlySet<string> | undefined;
}

/** Whether the search text is long enough to search at all (any length for names). */
export const hasText = (q: Pick<ListQuery, 'text'>): boolean => q.text.trim().length > 0;

export function matchSession(s: QuerySession, q: ListQuery, ctx: MatchContext): boolean {
  if (q.status.length > 0 && !q.status.includes(statusOf(s))) return false;
  if (q.ship.length > 0 && !q.ship.some((f) => shipMatches(s, f))) return false;
  if (q.kind.length > 0 && !q.kind.includes(s.kind)) return false;
  if (q.place.length > 0 && !q.place.includes(placeOf(s))) return false;
  const text = q.text.trim().toLowerCase();
  if (!text) return true;
  if (ctx.label.toLowerCase().includes(text)) return true;
  if (ctx.placeName?.toLowerCase().includes(text)) return true;
  return Boolean(q.messages && ctx.hits?.has(s.id));
}

const activity = (s: QuerySession) => s.lastOutputAt ?? s.startedAt;

/** The order of a list for `sort`; `labelOf` gives the shown name (for Name A–Z). */
export function comparator<T extends QuerySession>(
  sort: SortKey,
  labelOf: (s: T) => string,
): (a: T, b: T) => number {
  switch (sort) {
    case 'ship':
      return (a, b) => compareByShip(a, b);
    case 'recent':
      return (a, b) => activity(b) - activity(a);
    case 'name':
      return (a, b) =>
        labelOf(a).localeCompare(labelOf(b), undefined, { sensitivity: 'base', numeric: true }) ||
        b.startedAt - a.startedAt;
    case 'created':
      return (a, b) => b.startedAt - a.startedAt;
  }
}

/** The sessions the query keeps, in its order. */
export function applyQuery<T extends QuerySession>(
  list: readonly T[],
  q: ListQuery,
  ctx: (s: T) => MatchContext,
): T[] {
  const c = new Map<string, MatchContext>();
  const of = (s: T) => {
    let v = c.get(s.id);
    if (!v) {
      v = ctx(s);
      c.set(s.id, v);
    }
    return v;
  };
  return list.filter((s) => matchSession(s, q, of(s))).sort(comparator(q.sort, (s) => of(s).label));
}

/** One flat list instead of the groups: while searching, unless the groups are kept. */
export const isFlat = (q: ListQuery): boolean => q.grouping === 'auto' && hasText(q);

/** How many choices differ from the defaults (the dot on the menu button; the search text is not counted). */
export function activeCount(q: ListQuery): number {
  return (
    q.status.length +
    q.ship.length +
    q.kind.length +
    q.place.length +
    Number(q.sort !== DEFAULT_QUERY.sort) +
    Number(q.grouping !== DEFAULT_QUERY.grouping) +
    Number(q.messages)
  );
}
