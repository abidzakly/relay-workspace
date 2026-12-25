import { useMemo } from 'react';
import { useSessions, type SessionView } from './sessionApi';

/** In-app MR pages only: `?returnTo=` must never send the Cockpit anywhere else. */
export const isMrReturnPath = (p: string | null | undefined): p is string =>
  !!p && /^\/(mrs|review)\/[^\s\\]*$/.test(p) && !p.startsWith('//');

/** The MR's agent sessions (started from its threads or "Make more changes"), the newest live one first. */
export function useMrSessions(repo: string, iid: number): SessionView[] {
  const sessions = useSessions().data;
  return useMemo(
    () =>
      (sessions ?? [])
        .filter(
          (s) =>
            s.mr?.repoId === repo &&
            s.mr.iid === iid &&
            (s.state !== 'exited' || s.restorable === true),
        )
        .sort((a, b) => b.startedAt - a.startedAt),
    [sessions, repo, iid],
  );
}

/** The board card's agent sessions that have not ended (a paused one still counts), the newest first. */
export function useCardSessions(cardId: string): SessionView[] {
  const sessions = useSessions().data;
  return useMemo(() => cardSessionsOf(sessions ?? [], cardId), [sessions, cardId]);
}

export function cardSessionsOf(sessions: readonly SessionView[], cardId: string): SessionView[] {
  return sessions
    .filter((s) => s.cardId === cardId && (s.state !== 'exited' || s.restorable === true))
    .sort((a, b) => b.startedAt - a.startedAt);
}

/** The Cockpit view of one session, with a way back to the MR page it was opened from. */
export function sessionHref(s: { id: string; workspaceId: string }, returnTo?: string): string {
  const q = new URLSearchParams({ ws: s.workspaceId, session: s.id, tab: 'agent' });
  if (isMrReturnPath(returnTo)) q.set('returnTo', returnTo);
  return `/cockpit?${q.toString()}`;
}

export type SessionStateKey = 'working' | 'needsYou' | 'done' | 'idle' | 'paused';

/** The state of an agent session as a key (for translated text); the same rule as `sessionStateLabel`. */
export function sessionStateKey(s: SessionView): SessionStateKey {
  if (s.state === 'exited') return 'paused';
  if (s.waiting && s.asking === false) return s.seen ? 'idle' : 'done';
  if (s.waiting) return 'needsYou';
  return s.state === 'running' ? 'working' : 'idle';
}

/** One-word state of an agent session for a chip. */
export function sessionStateLabel(s: SessionView): string {
  if (s.state === 'exited') return 'paused';
  if (s.waiting && s.asking === false) return s.seen ? 'idle' : 'done';
  if (s.waiting) return 'needs you';
  return s.state === 'running' ? 'working' : 'idle';
}
