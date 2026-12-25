import { useTranslation } from 'react-i18next';
import { isConversationKind, type Workspace } from '@relay/shared';
import { BulkBar } from '@/cockpit/BulkBar';
import { parseDraftParam } from '@/cockpit/ChatDraft';
import { ChatList } from '@/cockpit/ChatList';
import { Helper } from '@/cockpit/Helper';
import { applyQuery, isFlat, type ListQuery } from '@/cockpit/listQuery';
import { ListToolbar } from '@/cockpit/ListToolbar';
import { useSessionMenu } from '@/cockpit/sessionMenu';
import { sessionLabel } from '@/cockpit/SessionDock';
import { useListFilter } from '@/cockpit/useListFilter';
import { WS_DOT } from '@/cockpit/wsColors';
import { isChat } from '@/lib/chatApi';
import type { SessionView } from '@/lib/sessionApi';
import { cn } from '@/lib/utils';

/** An agent outside the chats that is no longer running: paused (resumes on the next message) or ended (read-only). */
export const isStoppedAgent = (s: SessionView): boolean =>
  !isChat(s) && isConversationKind(s.kind) && s.state === 'exited';

/**
 * The bubble's Chats tab: every Cockpit chat (pinned, projects, the rest; the same list, menus and drag and drop as
 * the Cockpit), then the stopped agents by workspace, paused ones before ended ones. A chat or agent opens here.
 */
export function ChatsTab({
  sessions,
  workspaces,
  active,
  onOpenSession,
  onStartChat,
  onOpenInCockpit,
}: {
  sessions: readonly SessionView[];
  workspaces: readonly Workspace[];
  active: string | null;
  onOpenSession: (id: string) => void;
  /** A new chat (in a project, or none): the bubble starts it at once. */
  onStartChat: (projectId: string | null) => void;
  onOpenInCockpit: (s: SessionView) => void;
}) {
  const stopped = sessions.filter(isStoppedAgent);
  const filter = useListFilter(
    'bubbleChats',
    sessions.filter((s) => isChat(s) || isStoppedAgent(s)),
    workspaces,
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar
        queryKey="bubbleChats"
        places={filter.places}
        kinds={filter.kinds}
        search={filter.search}
        className="shrink-0 px-2 pt-2"
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        <ChatList
          sessions={sessions}
          active={active}
          filter={filter}
          onOpen={(s) => {
            const draft = parseDraftParam(s.id);
            if (draft) onStartChat(draft.projectId);
            else onOpenSession(s.id);
          }}
        />
        <StoppedAgents
          stopped={stopped}
          sessions={sessions}
          workspaces={workspaces}
          q={filter.q}
          hits={filter.hits}
          snippets={filter.snippets}
          placeName={filter.placeName}
          onOpen={(s) => onOpenSession(s.id)}
          onOpenInCockpit={onOpenInCockpit}
        />
      </div>
      <BulkBar sessions={sessions} className="mx-2 mb-2 rounded-control" />
    </div>
  );
}

function StoppedAgents({
  stopped,
  sessions,
  workspaces,
  q,
  hits,
  snippets,
  placeName,
  onOpen,
  onOpenInCockpit,
}: {
  stopped: readonly SessionView[];
  sessions: readonly SessionView[];
  workspaces: readonly Workspace[];
  q: ListQuery;
  hits: ReadonlySet<string> | undefined;
  snippets: ReadonlyMap<string, string> | undefined;
  placeName: (s: SessionView) => string | null;
  onOpen: (s: SessionView) => void;
  onOpenInCockpit: (s: SessionView) => void;
}) {
  const { t } = useTranslation();
  const label = (s: SessionView) => sessionLabel(s, sessions, t);
  const menu = useSessionMenu(label, { onOpen, onOpenInCockpit });
  const kept = applyQuery(stopped, q, (s) => ({ label: label(s), placeName: placeName(s), hits }));
  // Paused before ended; inside each, the toolbar's order (ship order has no meaning here: newest first).
  const ordered = [...kept].sort(
    (a, b) =>
      Number(!a.restorable) - Number(!b.restorable) ||
      (q.sort === 'ship' ? b.startedAt - a.startedAt : 0),
  );
  if (ordered.length === 0) return null;
  const flat = isFlat(q);
  const groups: { key: string; title: string; dot: string | null; items: SessionView[] }[] = [];
  for (const s of ordered) {
    const key = flat ? 'all' : s.workspaceId;
    let g = groups.find((x) => x.key === key);
    if (!g) {
      const ws = workspaces.find((w) => w.id === s.workspaceId);
      g = flat
        ? { key, title: t('agentBubble.stopped.title'), dot: null, items: [] }
        : {
            key,
            title: ws?.name ?? t('cockpit.workspace.removed'),
            dot: ws ? WS_DOT[ws.color] : null,
            items: [],
          };
      groups.push(g);
    }
    g.items.push(s);
  }

  return (
    <section
      aria-label={t('agentBubble.stopped.title')}
      className="grid gap-1 border-t border-hairline pt-2"
    >
      {!flat && (
        <h3 className="px-2 text-2xs font-medium text-muted-foreground">
          {t('agentBubble.stopped.title')}
        </h3>
      )}
      {groups.map((g) => (
        <div key={g.key} className="grid gap-0.5 pt-1">
          <h4 className="flex items-center gap-1.5 px-2 text-2xs text-muted-foreground">
            {g.dot && <span aria-hidden className={cn('size-1.5 rounded-full', g.dot)} />}
            <span className="min-w-0 flex-1 truncate">{g.title}</span>
          </h4>
          <ul className="grid gap-0.5">
            {g.items.map((s) => {
              const where = flat ? placeName(s) : null;
              const word = s.restorable
                ? t('agentBubble.stopped.paused')
                : t('agentBubble.stopped.ended');
              const snippet = q.messages ? snippets?.get(s.id) : undefined;
              return (
                <li key={s.id} onContextMenu={(e) => menu.onContextMenu(e, s)}>
                  <button
                    type="button"
                    onClick={() => onOpen(s)}
                    title={s.restorable ? undefined : t('agentBubble.stopped.endedHint')}
                    className="flex w-full min-w-0 items-center gap-2 rounded-control px-2 py-1.5 text-left hover:bg-card/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <span className="grid w-5 shrink-0 place-items-center">
                      <Helper session={s} size="sm" showWord={false} />
                    </span>
                    <span className="grid min-w-0 flex-1">
                      <span
                        className={cn(
                          'truncate text-sm',
                          s.restorable ? 'text-foreground' : 'text-muted-foreground',
                        )}
                      >
                        {label(s)}
                      </span>
                      <span className="truncate text-2xs text-muted-foreground">
                        {where ? `${word} · ${where}` : word}
                      </span>
                      {snippet && (
                        <span className="line-clamp-2 text-2xs text-muted-foreground">
                          {snippet}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {menu.menu}
    </section>
  );
}
