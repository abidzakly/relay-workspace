import { isConversationKind, sessionMentionToken } from '@relay/shared';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useWorkspaces } from '@/lib/cockpitApi';
import { sessionStateKey, type SessionStateKey } from '@/lib/mrSessions';
import { useSessions, type SessionView } from '@/lib/sessionApi';
import type { MentionSession } from './types';

const RANK: Record<SessionStateKey, number> = {
  working: 0,
  needsYou: 1,
  done: 2,
  idle: 3,
  paused: 4,
};

/** Sessions `@session:` offers: agents and chats that have not ended, the active first, then the latest activity. */
export function mentionSessionsOf(
  sessions: readonly SessionView[],
  opts: { exclude?: string | null; where: (s: SessionView) => string },
): MentionSession[] {
  return sessions
    .filter(
      (s) =>
        s.id !== opts.exclude &&
        isConversationKind(s.kind) &&
        (s.state !== 'exited' || s.restorable === true),
    )
    .map((s) => ({ s, state: sessionStateKey(s) }))
    .sort(
      (a, b) =>
        RANK[a.state] - RANK[b.state] ||
        (b.s.lastOutputAt ?? b.s.startedAt) - (a.s.lastOutputAt ?? a.s.startedAt),
    )
    .map(({ s, state }) => ({
      id: s.id,
      title: s.title || s.id,
      token: sessionMentionToken(s.title, s.id),
      state,
      where: opts.where(s),
    }));
}

/** The `@session:` source of an agent's instruction box, read once its list first opens (`on`). */
export function useSessionMention(
  on: boolean,
  exclude?: string | null,
): { sessions: MentionSession[] | undefined; sessionsLoading: boolean } {
  const { t } = useTranslation();
  const q = useSessions({ enabled: on });
  const workspaces = useWorkspaces().data;
  const sessions = useMemo(() => {
    if (!q.data) return undefined;
    const names = new Map((workspaces ?? []).map((w) => [w.id, w.name] as const));
    return mentionSessionsOf(q.data, {
      exclude: exclude ?? null,
      where: (s) => (s.chat ? t('mention.sessionChat') : (names.get(s.workspaceId) ?? '')),
    });
  }, [q.data, workspaces, exclude, t]);
  return { sessions, sessionsLoading: on && q.isPending };
}
