import { diagnosisOfState, isConversationKind, verifyOfState, type BuildView } from '@relay/shared';
import type { SessionView } from '@/lib/sessionApi';
import { helperState } from '@/cockpit/Helper';
import { matchSession, type ListQuery, type MatchContext } from '@/cockpit/listQuery';

/**
 * Everything the agent bubble lists, in its groups: what waits for you first, then AI agents, the AI work on builds
 * and the terminals and running apps. Pure, so the grouping and the order are tested on their own.
 */

/** `agent`: a Claude/Codex/… session or chat. `terminal`: a shell, web or Flutter run. `build`: an AI build running. */
export type RunKind = 'agent' | 'terminal' | 'build' | 'buildChat';
export type RunGroup = 'needsYou' | 'agents' | 'builds' | 'terminals';

export const RUN_GROUPS: readonly RunGroup[] = ['needsYou', 'agents', 'builds', 'terminals'];

export type RunItem =
  | { key: string; kind: 'agent' | 'terminal'; group: RunGroup; at: number; session: SessionView }
  | { key: string; kind: 'build' | 'buildChat'; group: RunGroup; at: number; build: BuildView };

/** How far back a failed build's diagnosis chat stays in the list, and how many of them at most. */
export const BUILD_CHAT_DAYS = 7;
export const BUILD_CHATS_MAX = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

/** A build Relay's AI works on: "Fix with AI & retry", or the build that checks a quick fix. */
export function isAiBuild(b: BuildView): boolean {
  const st = b.job.state;
  return st.aiAssist != null || typeof st.aiRetryOf === 'string' || verifyOfState(st) !== null;
}

const sessionKey = (id: string) => `s:${id}`;
const buildKey = (id: string) => `b:${id}`;
const chatKey = (id: string) => `c:${id}`;

/** Whether an item can be stopped: a diagnosis chat has nothing running. */
export const isStoppable = (it: RunItem): boolean => it.kind !== 'buildChat';

/** What waits for you: an agent that asked something, or (for the badge) one whose finished turn you have not seen. */
export function attentionOf(s: SessionView): 'needs-you' | 'done' | null {
  const h = helperState(s);
  return h === 'needs-you' || h === 'done' ? h : null;
}

export function runItems(
  sessions: readonly SessionView[],
  builds: readonly BuildView[],
  now: number,
): RunItem[] {
  const out: RunItem[] = [];
  for (const s of sessions) {
    if (s.state === 'exited') continue;
    const agent = isConversationKind(s.kind);
    out.push({
      key: sessionKey(s.id),
      kind: agent ? 'agent' : 'terminal',
      group: helperState(s) === 'needs-you' ? 'needsYou' : agent ? 'agents' : 'terminals',
      at: s.lastOutputAt ?? s.startedAt,
      session: s,
    });
  }
  for (const b of builds) {
    const live = b.job.status === 'queued' || b.job.status === 'running';
    if (live && isAiBuild(b)) {
      out.push({
        key: buildKey(b.job.id),
        kind: 'build',
        group: 'builds',
        at: b.job.updatedAt,
        build: b,
      });
    }
  }
  const chats = builds
    .filter(
      (b) =>
        b.job.status === 'failed' &&
        diagnosisOfState(b.job.state) !== null &&
        now - (b.job.finishedAt ?? b.job.updatedAt) <= BUILD_CHAT_DAYS * DAY_MS,
    )
    .sort((a, b) => b.job.updatedAt - a.job.updatedAt)
    .slice(0, BUILD_CHATS_MAX);
  for (const b of chats) {
    out.push({
      key: chatKey(b.job.id),
      kind: 'buildChat',
      group: 'builds',
      at: b.job.updatedAt,
      build: b,
    });
  }
  return out.sort(
    (a, b) => RUN_GROUPS.indexOf(a.group) - RUN_GROUPS.indexOf(b.group) || b.at - a.at,
  );
}

/** The badge's count: agents that need you, plus finished turns you have not looked at. */
export function attentionCount(sessions: readonly SessionView[]): number {
  return sessions.filter((s) => s.state !== 'exited' && attentionOf(s) !== null).length;
}

/**
 * The Running tab with its toolbar: sessions go through the same filters as the Cockpit; builds have no status, kind
 * or place, so any of those filters hides them, and the search looks at their name. The groups keep their order; the
 * sort orders the rows inside each group ("Ship order" keeps the newest first).
 */
export function filterRunItems(
  items: readonly RunItem[],
  q: ListQuery,
  ctx: (it: RunItem) => MatchContext,
): RunItem[] {
  const narrowed = q.status.length + q.ship.length + q.kind.length + q.place.length > 0;
  const text = q.text.trim().toLowerCase();
  const kept = items.filter((it) =>
    'session' in it
      ? matchSession(it.session, q, ctx(it))
      : !narrowed && (!text || ctx(it).label.toLowerCase().includes(text)),
  );
  if (q.sort === 'ship') return kept;
  const startOf = (it: RunItem) =>
    'session' in it ? it.session.startedAt : it.build.job.createdAt;
  const within = (a: RunItem, b: RunItem): number => {
    switch (q.sort) {
      case 'name':
        return ctx(a).label.localeCompare(ctx(b).label, undefined, {
          sensitivity: 'base',
          numeric: true,
        });
      case 'created':
        return startOf(b) - startOf(a);
      default:
        return b.at - a.at;
    }
  };
  return [...kept].sort(
    (a, b) => RUN_GROUPS.indexOf(a.group) - RUN_GROUPS.indexOf(b.group) || within(a, b),
  );
}
