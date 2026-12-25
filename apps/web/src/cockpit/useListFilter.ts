import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Workspace } from '@relay/shared';
import { isChat, useChatConfig } from '@/lib/chatApi';
import { useSessionSearch } from '@/lib/chatStorageApi';
import type { SessionView } from '@/lib/sessionApi';
import type { ListQuery } from './listQuery';
import { useListQuery, type ListQueryKey } from './listQueryStore';
import type { MessageSearchState, PlaceOption } from './ListToolbar';

export interface ListFilter {
  q: ListQuery;
  /** Projects and workspaces to filter by (only those the list holds). */
  places: PlaceOption[];
  kinds: string[];
  search: MessageSearchState;
  /** Sessions the message search found, and the text around each match. */
  hits: ReadonlySet<string> | undefined;
  snippets: ReadonlyMap<string, string> | undefined;
  /** The name of a project or workspace, for the search and the tag on a flat list's row. */
  placeName: (s: SessionView) => string | null;
}

/** What a session list needs for its toolbar: the saved query, the choices it offers and the message search. */
export function useListFilter(
  key: ListQueryKey,
  sessions: readonly SessionView[],
  workspaces: readonly Workspace[],
): ListFilter {
  const { t } = useTranslation();
  const q = useListQuery(key);
  const projects = useChatConfig().data?.projects;
  const found = useSessionSearch(q.text, q.messages);

  const places = useMemo(() => {
    const out: PlaceOption[] = [];
    const chats = sessions.filter(isChat);
    if (chats.length > 0) {
      for (const p of projects ?? []) out.push({ value: `p:${p.id}`, label: p.name });
      if (chats.some((s) => !s.chat?.projectId)) {
        out.push({ value: 'p:none', label: t('cockpit.listQuery.noProject') });
      }
    }
    const used = new Set(sessions.filter((s) => !isChat(s)).map((s) => s.workspaceId));
    for (const w of workspaces) if (used.has(w.id)) out.push({ value: `w:${w.id}`, label: w.name });
    return out;
  }, [sessions, workspaces, projects, t]);

  const kinds = useMemo(() => [...new Set(sessions.map((s) => s.kind))].sort(), [sessions]);

  const placeName = (s: SessionView): string | null => {
    if (s.chat) {
      const id = s.chat.projectId;
      return id ? (projects?.find((p) => p.id === id)?.name ?? null) : null;
    }
    return workspaces.find((w) => w.id === s.workspaceId)?.name ?? null;
  };

  return {
    q,
    places,
    kinds,
    search: { loading: found.loading, partial: found.partial, error: found.error },
    hits: found.hits,
    snippets: found.snippets,
    placeName,
  };
}
