import type { CockpitSession, Workspace } from '@relay/shared';
import { isChat } from '@/lib/chatApi';
import type { SessionView } from '@/lib/sessionApi';
import { ChatList } from './ChatList';
import { ListToolbar } from './ListToolbar';
import type { ListQueryKey } from './listQueryStore';
import { useListFilter } from './useListFilter';

/**
 * The chat list with its toolbar above it (search, filters, sort), for the places that show only chats: the Classic
 * Cockpit's Chats sheet and the agent bubble's Chats tab. Workspace filters picked elsewhere do not hide chats here.
 */
export function FilteredChatList({
  queryKey,
  sessions,
  workspaces,
  active,
  onOpen,
  toolbarClassName,
}: {
  queryKey: ListQueryKey;
  sessions: readonly SessionView[];
  workspaces: readonly Workspace[];
  active: string | null;
  onOpen: (s: Pick<CockpitSession, 'id' | 'workspaceId'>) => void;
  toolbarClassName?: string;
}) {
  const chats = sessions.filter(isChat);
  const filter = useListFilter(queryKey, chats, workspaces);
  const q = { ...filter.q, place: filter.q.place.filter((p) => p.startsWith('p:')) };
  return (
    <>
      <ListToolbar
        queryKey={queryKey}
        places={filter.places}
        kinds={filter.kinds}
        search={filter.search}
        className={toolbarClassName}
      />
      <ChatList sessions={sessions} active={active} onOpen={onOpen} filter={{ ...filter, q }} />
    </>
  );
}
