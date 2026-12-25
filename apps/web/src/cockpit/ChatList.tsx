import { ChevronRight, Folder, FolderPlus, MessageSquarePlus, Pin } from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CHAT_WORKSPACE_ID,
  shipStatus,
  type ChatProject,
  type CockpitSession,
} from '@relay/shared';
import { isNaming, SessionName } from './SessionName';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/loading';
import { describeError } from '@/lib/api';
import {
  isChat,
  useChatConfig,
  useCreateProject,
  usePickChatFolder,
  useRemoveProject,
  useDeleteChat,
  useRenameProject,
  useUpdateChat,
} from '@/lib/chatApi';
import { useSessionsLoad, type SessionView } from '@/lib/sessionApi';
import { sizeLabel, useChatStorage } from '@/lib/chatStorageApi';
import { cn } from '@/lib/utils';
import { ChatDnd, ChatDropZone, patchForDrop, useChatDrag, type ChatDropTarget } from './ChatDnd';
import { draftParam } from './ChatDraft';
import { helperState } from './Helper';
import { SessionsLoadError, SessionsLoading } from './SessionsLoading';
import { StatusDot } from './StatusDot';
import { TaskCount } from './TaskCount';
import { ShipBadge } from './ShipBadge';
import { ContextMeter } from './ContextMeter';
import { useEndParts } from './EndPartsDialog';
import { useRowPeek } from './keyPoints/useRowPeek';
import { useBulkSessions } from '@/lib/bulkSessions';
import { useChatFolds } from './chatFoldStore';
import { isPickClick, useSelection } from './chatSelection';
import { ContextMenu, RowMenu, useContextMenu, type MenuItem } from './rowMenu';
import { activeCount, applyQuery, DEFAULT_QUERY, hasText, isFlat } from './listQuery';
import type { ListFilter } from './useListFilter';
import {
  baseTitle,
  earlierParts,
  foldParts,
  partsOf,
  shownPartState,
  type PartFields,
  type PartInfo,
} from './sessionParts';
import {
  chainOpen,
  EarlierPartsToggle,
  PART_TONE,
  PartBadge,
  PartStateIcon,
  partWord,
  usePartsOpen,
} from './PartPieces';

export { RowMenu };

/**
 * Cockpit chats like a desktop chat app: pinned chats, projects (a folder each, with their chats), then the other chats.
 * A chat is renamed in place, pinned, moved between projects or deleted from its row's menu; it can also be dragged
 * onto Pinned, into a project or out to Chats (ChatDnd).
 */

/** A chat's name: its own title once named (by AI or by hand), else "New chat". */
export function chatTitle(s: Pick<CockpitSession, 'title' | 'chat'>, untitled: string): string {
  return s.chat?.titleSource ? baseTitle(s.title) : untitled;
}

export function ChatList({
  sessions,
  active,
  onOpen,
  filter,
}: {
  sessions: readonly SessionView[];
  active: string | null;
  onOpen: (s: Pick<CockpitSession, 'id' | 'workspaceId'>) => void;
  /** The list's search, filters and sort (the toolbar above it); unset, every chat in ship order. */
  filter?: Pick<ListFilter, 'q' | 'hits' | 'snippets' | 'placeName'>;
}) {
  const { t } = useTranslation();
  const config = useChatConfig();
  const load = useSessionsLoad();
  const [newProject, setNewProject] = useState(false);
  const closedProjects = useChatFolds((x) => x.closedProjects);
  const toggleProject = useChatFolds((x) => x.toggleProject);
  const openProject = useChatFolds((x) => x.openProject);
  const { confirm, confirmDialog } = useConfirm();
  const removeProject = useRemoveProject();
  const renameProject = useRenameProject();
  const [renamingProject, setRenamingProject] = useState<string | null>(null);
  const move = useUpdateChat();
  const selection = useSelection();
  const projectMenu = useContextMenu();
  const [menuProject, setMenuProject] = useState<string | null>(null);

  const projects = config.data?.projects ?? [];
  const untitled = t('cockpit.chats.untitled');
  const q = filter?.q ?? DEFAULT_QUERY;
  const matches = applyQuery(sessions.filter(isChat), q, (s) => ({
    label: chatTitle(s, untitled),
    placeName: filter?.placeName(s) ?? null,
    hits: filter?.hits,
  }));
  // While searching (unless the groups are kept) the matches show as one list; with any filter, empty projects hide.
  const flat = isFlat(q);
  // A chat that continued in another is one piece of work: grouped, its live part stands for it and the earlier
  // parts fold under it (where the live part sits: pinned, its project); a search lists every matching part.
  const parts = partsOf(sessions.filter(isChat));
  const partsOpenMap = usePartsOpen((x) => x.open);
  const togglePart = usePartsOpen((x) => x.toggle);
  const chats = flat ? matches : foldParts(matches, parts);
  const earlierOf = (s: SessionView) => {
    const info = parts.get(s.id);
    const earlier = flat || !info ? [] : earlierParts(s, parts);
    const chain = info && earlier.length > 0 ? chainOpen(info, active, partsOpenMap) : null;
    return { earlier, chain };
  };
  const narrowed = hasText(q) || activeCount(q) - Number(q.sort !== 'ship') > 0;
  const known = new Set(projects.map((p) => p.id));
  const pinned = chats.filter((s) => s.chat?.pinned);
  const loose = chats.filter(
    (s) => !s.chat?.pinned && !(s.chat?.projectId && known.has(s.chat.projectId)),
  );
  // A new chat opens at once as an empty page; it is made on the server when its first message is sent.
  const startChat = (projectId?: string) =>
    onOpen({ id: draftParam(projectId), workspaceId: CHAT_WORKSPACE_ID });

  if (config.data && !config.data.supported) return null;

  // The chats in the order the list shows them, for Shift-click ranges.
  const inProject = (id: string) =>
    chats.filter((s) => !s.chat?.pinned && s.chat?.projectId === id);
  const order = (
    flat
      ? chats
      : [
          ...pinned,
          ...projects.flatMap((p) => (closedProjects[p.id] ? [] : inProject(p.id))),
          ...loose,
        ]
  ).flatMap((s) => {
    const { earlier, chain } = earlierOf(s);
    return [s.id, ...(chain?.open ? earlier.map((p) => p.id) : [])];
  });
  const one = (s: SessionView, child: boolean) => (
    <ChatRow
      key={s.id}
      s={s}
      on={s.id === active}
      selected={selection.scope === 'chats' && selection.ids.includes(s.id)}
      order={order}
      projects={projects}
      onOpen={onOpen}
      place={flat ? (filter?.placeName(s) ?? null) : null}
      snippet={q.messages ? filter?.snippets?.get(s.id) : undefined}
      parts={parts}
      child={child}
    />
  );
  const row = (s: SessionView) => {
    const { earlier, chain } = earlierOf(s);
    if (!chain) return one(s, false);
    return (
      <Fragment key={s.id}>
        {one(s, false)}
        <li className="pl-7">
          <EarlierPartsToggle
            count={earlier.length}
            open={chain.open}
            onToggle={() => togglePart(chain.key, chain.open)}
          />
        </li>
        {chain.open && (
          <li>
            <ul className="ml-3.5 grid gap-0.5 border-l border-hairline pl-1.5">
              {earlier.map((p) => one(p, true))}
            </ul>
          </li>
        )}
      </Fragment>
    );
  };
  const byId = (id: string) => chats.find((s) => s.id === id);
  /** A picked row drags every picked chat with it. */
  const dragGroup = (id: string): readonly string[] =>
    selection.scope === 'chats' && selection.ids.includes(id) ? selection.ids : [id];
  const targetLabel = (target: ChatDropTarget) =>
    target.kind === 'pinned'
      ? t('cockpit.chats.pinned')
      : target.kind === 'loose'
        ? t('cockpit.chats.recent')
        : (projects.find((p) => p.id === target.id)?.name ?? t('cockpit.chats.projects'));
  const drop = (dragged: string, target: ChatDropTarget) => {
    for (const id of dragGroup(dragged)) {
      const s = byId(id);
      const patch = s && patchForDrop(s.chat, target, known);
      if (patch) move.mutate({ id, patch });
    }
  };

  /** A project's menu, for its "…" button and a right-click on its header. */
  const projectItems = (p: ChatProject, items: readonly SessionView[]): MenuItem[] => [
    {
      key: 'rename',
      label: t('cockpit.chats.rename'),
      run: () => setRenamingProject(p.id),
    },
    ...(items.length > 0
      ? [
          {
            key: 'select',
            label: t('cockpit.bulk.selectAll'),
            run: () =>
              selection.setAll(
                items.map((s) => s.id),
                'chats',
              ),
          },
        ]
      : []),
    {
      key: 'remove',
      label: t('cockpit.chats.projectRemove'),
      danger: true,
      run: async () => {
        const ok = await confirm({
          title: t('cockpit.chats.projectRemoveTitle', { name: p.name }),
          description: t('cockpit.chats.projectRemoveBody'),
          confirmLabel: t('cockpit.chats.projectRemove'),
          destructive: true,
        });
        if (ok) removeProject.mutate(p.id, { onSuccess: () => openProject(p.id) });
      },
    },
  ];
  const menuOf = menuProject ? projects.find((p) => p.id === menuProject) : undefined;

  return (
    <ChatDnd
      titleOf={(id) => {
        const s = byId(id);
        return s ? chatTitle(s, untitled) : untitled;
      }}
      targetLabel={targetLabel}
      onDrop={drop}
      onHoverProject={openProject}
      overlay={(id) => {
        const s = byId(id);
        return s ? <ChatRowGhost s={s} count={dragGroup(id).length} /> : null;
      }}
    >
      {(dragging) => (
        <section className="grid gap-1 pb-2" aria-label={t('cockpit.chats.title')}>
          <div className="flex items-center gap-1 px-2 pt-1">
            <h3 className="min-w-0 flex-1 truncate text-2xs font-medium text-muted-foreground">
              {t('cockpit.chats.title')}
            </h3>
            <IconButton
              label={t('cockpit.chats.newProject')}
              onClick={() => setNewProject(true)}
              icon={<FolderPlus className="size-3.5" aria-hidden />}
            />
            <IconButton
              label={t('cockpit.chats.newChat')}
              onClick={() => startChat()}
              icon={<MessageSquarePlus className="size-3.5" aria-hidden />}
            />
          </div>
          {move.error && (
            <p className="px-2 text-2xs text-destructive">{describeError(move.error)}</p>
          )}

          {flat && chats.length > 0 && (
            <Group title={t('cockpit.listQuery.results', { count: chats.length })}>
              {chats.map(row)}
            </Group>
          )}

          {!flat && (pinned.length > 0 || dragging) && (
            <ChatDropZone target={{ kind: 'pinned' }}>
              <Group
                title={t('cockpit.chats.pinned')}
                icon={<Pin className="size-3" aria-hidden />}
              >
                {pinned.length > 0 ? (
                  pinned.map(row)
                ) : (
                  <DropHint text={t('cockpit.chats.dnd.dropToPin')} />
                )}
              </Group>
            </ChatDropZone>
          )}

          {(flat ? [] : projects).map((p) => {
            const items = chats.filter((s) => !s.chat?.pinned && s.chat?.projectId === p.id);
            const open = !closedProjects[p.id];
            // Filtered, a project with no match steps aside (a drag still shows it, to drop into).
            if (narrowed && items.length === 0 && !dragging) return null;
            return (
              <ChatDropZone
                key={p.id}
                target={{ kind: 'project', id: p.id }}
                className="grid gap-0.5"
              >
                <div
                  onContextMenu={(e) => {
                    setMenuProject(p.id);
                    projectMenu.onContextMenu(e);
                  }}
                  className="group/project flex items-center gap-0.5 rounded-control px-1 hover:bg-card/60"
                >
                  <button
                    type="button"
                    onClick={() => toggleProject(p.id)}
                    aria-expanded={open}
                    aria-label={
                      open
                        ? t('cockpit.chats.collapse', { name: p.name })
                        : t('cockpit.chats.expand', { name: p.name })
                    }
                    title={t('cockpit.chats.folderOf', { path: p.path })}
                    className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 text-left text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <ChevronRight
                      className={cn(
                        'size-3.5 shrink-0 text-muted-foreground transition-transform',
                        open && 'rotate-90',
                      )}
                      aria-hidden
                    />
                    <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    {renamingProject === p.id ? (
                      <InlineName
                        initial={p.name}
                        label={t('cockpit.chats.projectRename')}
                        onDone={(name) => {
                          setRenamingProject(null);
                          if (name && name !== p.name) renameProject.mutate({ id: p.id, name });
                        }}
                      />
                    ) : (
                      <span className="truncate font-medium">{p.name}</span>
                    )}
                  </button>
                  <IconButton
                    label={t('cockpit.chats.newChatIn', { name: p.name })}
                    onClick={() => startChat(p.id)}
                    className="opacity-0 group-focus-within/project:opacity-100 group-hover/project:opacity-100"
                    icon={<MessageSquarePlus className="size-3.5" aria-hidden />}
                  />
                  <RowMenu label={t('cockpit.chats.projectMenu')} items={projectItems(p, items)} />
                </div>
                {open && (
                  <ul className="grid gap-0.5 pl-3">
                    {items.length === 0 ? (
                      <li className="px-2 py-1 text-2xs text-muted-foreground">
                        {t('cockpit.chats.projectEmpty')}
                      </li>
                    ) : (
                      items.map(row)
                    )}
                  </ul>
                )}
              </ChatDropZone>
            );
          })}

          {!flat && (loose.length > 0 || (projects.length > 0 && !narrowed) || dragging) && (
            <ChatDropZone target={{ kind: 'loose' }}>
              <Group title={projects.length > 0 || dragging ? t('cockpit.chats.recent') : null}>
                {loose.length > 0 ? (
                  loose.map(row)
                ) : dragging ? (
                  <DropHint text={t('cockpit.chats.dnd.dropToLoose')} />
                ) : null}
              </Group>
            </ChatDropZone>
          )}
          {chats.length === 0 &&
            (narrowed && sessions.some(isChat) ? (
              <p className="px-2 py-1 text-2xs text-muted-foreground">
                {t('cockpit.listQuery.noMatch')}
              </p>
            ) : load.loading ? (
              <SessionsLoading variant="rows" />
            ) : load.error ? (
              <SessionsLoadError error={load.error} onRetry={load.retry} compact />
            ) : projects.length === 0 ? (
              <p className="px-2 py-1 text-2xs text-muted-foreground">{t('cockpit.chats.empty')}</p>
            ) : null)}

          <NewProjectDialog
            open={newProject}
            home={config.data?.home ?? ''}
            onClose={() => setNewProject(false)}
          />
          <ContextMenu
            state={projectMenu}
            label={t('cockpit.chats.projectMenu')}
            items={menuOf ? projectItems(menuOf, inProject(menuOf.id)) : []}
          />
          {confirmDialog}
        </section>
      )}
    </ChatDnd>
  );
}

function DropHint({ text }: { text: string }) {
  return (
    <li className="rounded-control border border-dashed border-hairline px-2.5 py-1.5 text-2xs text-muted-foreground">
      {text}
    </li>
  );
}

/** The row that follows the pointer while a chat is dragged; `count` > 1 when picked chats go with it. */
function ChatRowGhost({ s, count }: { s: SessionView; count: number }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2 rounded-control bg-card px-2.5 py-1.5 text-sm text-foreground shadow-float">
      <StatusDot state={helperState(s)} />
      <SessionName
        className="min-w-0 flex-1"
        title={chatTitle(s, t('cockpit.chats.untitled'))}
        naming={isNaming(s)}
      />
      {count > 1 && (
        <span className="shrink-0 rounded-full bg-primary px-1.5 text-2xs font-semibold text-primary-foreground">
          {t('cockpit.bulk.more', { count: count - 1 })}
        </span>
      )}
    </div>
  );
}

function Group({
  title,
  icon,
  children,
}: {
  title: string | null;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-0.5 pt-1">
      {title && (
        <h4 className="flex items-center gap-1 px-2 text-2xs text-muted-foreground">
          {icon}
          {title}
        </h4>
      )}
      <ul className="grid gap-0.5">{children}</ul>
    </div>
  );
}

function IconButton({
  label,
  icon,
  onClick,
  disabled,
  className,
}: {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'grid size-7 shrink-0 place-items-center rounded-control text-muted-foreground transition-colors hover:bg-card/70 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50',
        className,
      )}
    >
      {icon}
    </button>
  );
}

function ChatRow({
  s,
  on,
  selected,
  order,
  projects,
  onOpen,
  place,
  snippet,
  parts,
  child = false,
}: {
  s: SessionView;
  on: boolean;
  /** Every chat's place in its piece of work (Part n of N). */
  parts: ReadonlyMap<string, PartInfo<PartFields>>;
  /** An earlier part, folded under the live one. */
  child?: boolean;
  /** A flat list's tag: the chat's project. */
  place?: string | null;
  /** The text around a message-search match. */
  snippet?: string | undefined;
  /** Picked for a bulk action (Cmd/Ctrl- or Shift-click). */
  selected: boolean;
  /** Every chat id in list order, for a Shift-click range. */
  order: readonly string[];
  projects: readonly ChatProject[];
  onOpen: (s: Pick<CockpitSession, 'id' | 'workspaceId'>) => void;
}) {
  const { t } = useTranslation();
  const update = useUpdateChat();
  const remove = useDeleteChat();
  const { confirm, confirmDialog } = useConfirm();
  const { choose, choiceDialog } = useEndParts();
  const bulk = useBulkSessions();
  const [renaming, setRenaming] = useState(false);
  const pick = useSelection((x) => x.pick);
  const clearPicked = useSelection((x) => x.clear);
  // The bulk bar's Rename, with this one row picked.
  const asked = useSelection((x) => x.renaming === s.id);
  useEffect(() => {
    if (!asked) return;
    setRenaming(true);
    useSelection.getState().rename(null);
  }, [asked]);
  const title = chatTitle(s, t('cockpit.chats.untitled'));
  const state = shipStatus(s) === 'needs-you' ? 'needs-you' : helperState(s);
  const ship = shipStatus(s);
  // A moved-on or ended part shows its icon and word instead of the dot; a paused one keeps the idle dot.
  const ps = shownPartState(s);
  const psWord = ps === 'active' ? null : partWord(t, ps, s, parts);
  const projectId = s.chat?.projectId ?? null;
  const drag = useChatDrag(s.id, renaming);
  const size = useChatSize(s.id);
  const sizeHint = size ? t('cockpit.chats.sizeHint', { size: sizeLabel(size.bytes) }) : null;
  const folderTitle = s.chat?.dir ? t('cockpit.chats.folderOf', { path: s.chat.dir }) : title;
  const ctx = useContextMenu();
  // Hold the row for its key points.
  const hold = useRowPeek({
    sessionId: s.id,
    name: title,
    onOpen: () => onOpen(s),
    disabled: renaming,
  });
  const items: MenuItem[] = [
    { key: 'rename', label: t('cockpit.chats.rename'), run: () => setRenaming(true) },
    {
      key: 'pin',
      label: s.chat?.pinned ? t('cockpit.chats.unpin') : t('cockpit.chats.pin'),
      run: () => update.mutate({ id: s.id, patch: { pinned: !s.chat?.pinned } }),
    },
    ...(projects.length > 0
      ? [
          { key: 'move', label: t('cockpit.chats.moveTo'), heading: true, run: () => {} },
          ...projects
            .filter((p) => p.id !== projectId)
            .map((p) => ({
              key: `p:${p.id}`,
              label: p.name,
              indent: true,
              run: () => update.mutate({ id: s.id, patch: { projectId: p.id } }),
            })),
          ...(projectId
            ? [
                {
                  key: 'p:none',
                  label: t('cockpit.chats.noProject'),
                  indent: true,
                  run: () => update.mutate({ id: s.id, patch: { projectId: null } }),
                },
              ]
            : []),
        ]
      : []),
    ...(ship !== 'done' && ship !== 'running'
      ? [
          {
            key: 'mark-done',
            label: t('cockpit.ship.markDone'),
            run: () => update.mutate({ id: s.id, patch: { ship: { doneAt: Date.now() } } }),
          },
        ]
      : []),
    {
      key: 'delete',
      label: t('cockpit.chats.delete'),
      danger: true,
      run: async () => {
        // The live part of a chat with earlier parts: delete this part, or all of them.
        const info = parts.get(s.id);
        if (info && info.total > 1 && info.chain.live.id === s.id) {
          const pick = await choose({ name: title, total: info.total, chat: true });
          if (pick === 'this') remove.mutate(s.id);
          if (pick === 'all')
            bulk.mutate({ ids: info.chain.parts.map((p) => p.id), op: { kind: 'end' } });
          return;
        }
        const ok = await confirm({
          title: t('cockpit.chats.deleteTitle', { name: title }),
          description: t('cockpit.chats.deleteBody'),
          confirmLabel: t('cockpit.chats.delete'),
          destructive: true,
        });
        if (ok) remove.mutate(s.id);
      },
    },
  ];
  return (
    <li
      ref={drag.setNodeRef}
      onContextMenu={
        renaming
          ? undefined
          : (e) => {
              // A touch hold also raises the context menu: the key points card answered it.
              if (hold.justHeld()) e.preventDefault();
              else ctx.onContextMenu(e);
            }
      }
      className={cn('group/chat relative flex items-center', drag.isDragging && 'opacity-40')}
    >
      {renaming ? (
        <div className="flex min-w-0 flex-1 px-2.5 py-1.5">
          <InlineName
            initial={title}
            label={t('cockpit.chats.renameLabel')}
            onDone={(name) => {
              setRenaming(false);
              if (name && name !== title) update.mutate({ id: s.id, patch: { title: name } });
            }}
          />
        </div>
      ) : (
        <button
          type="button"
          {...hold.bind(drag.handle)}
          onClick={(e) => {
            if (hold.justHeld()) return;
            if (isPickClick(e)) {
              e.preventDefault();
              pick(s.id, 'chats', e, order);
              return;
            }
            clearPicked();
            onOpen(s);
          }}
          onDoubleClick={(e) => {
            if (!isPickClick(e)) setRenaming(true);
          }}
          aria-current={on ? 'page' : undefined}
          title={`${sizeHint ? `${folderTitle}\n${sizeHint}` : folderTitle}\n${t('chatView.keyPoints.hold')}`}
          data-holding={hold.holding ? '' : undefined}
          className={cn(
            'ck-hold flex min-w-0 flex-1 items-center gap-2 rounded-control px-2.5 py-1.5 pr-8 text-left text-sm transition-colors select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            selected
              ? 'bg-primary/10 text-foreground ring-1 ring-primary/30'
              : on
                ? 'bg-card text-foreground shadow-rest'
                : 'text-muted-foreground hover:bg-card/60 hover:text-foreground',
            child && 'py-1 text-xs',
            !on && !selected && PART_TONE[ps],
          )}
        >
          {ps === 'active' ? (
            <StatusDot state={state} />
          ) : (
            <span title={psWord ?? undefined} className="inline-flex">
              <PartStateIcon state={ps} className="size-3" />
            </span>
          )}
          {place || snippet ? (
            <span className="grid min-w-0 flex-1">
              <SessionName
                className={cn(state === 'needs-you' && 'font-semibold text-foreground')}
                title={title}
                naming={isNaming(s)}
              />
              {/* The project (user content) and the matched message text (AI or user content): shown as written. */}
              {place && <span className="truncate text-2xs text-muted-foreground">{place}</span>}
              {snippet && (
                <span className="line-clamp-2 text-2xs text-muted-foreground">{snippet}</span>
              )}
            </span>
          ) : (
            <SessionName
              className={cn(
                'min-w-0 flex-1',
                state === 'needs-you' && 'font-semibold text-foreground',
              )}
              title={title}
              naming={isNaming(s)}
            />
          )}
          {ps === 'moved' && psWord && (
            <span className="max-w-24 shrink-0 truncate text-2xs text-muted-foreground">
              {psWord}
            </span>
          )}
          <PartBadge info={parts.get(s.id)} />
          <ShipBadge session={s} />
          <TaskCount session={s} tasks={s.tasks} />
          <ContextMeter usage={s.context} compact />
          {size?.heavy && (
            <span
              className="shrink-0 rounded-full bg-warning/15 px-1.5 font-mono text-2xs text-warning"
              title={t('cockpit.chats.sizeBadge', { size: sizeLabel(size.bytes) })}
            >
              {sizeLabel(size.bytes)}
            </span>
          )}
          {ps === 'ended' && psWord && <span className="sr-only">{psWord}</span>}
          {selected && <span className="sr-only">{t('cockpit.bulk.picked')}</span>}
        </button>
      )}
      {!renaming && (
        <RowMenu
          label={t('cockpit.chats.menu')}
          className="absolute right-0.5 opacity-0 group-focus-within/chat:opacity-100 group-hover/chat:opacity-100"
          items={items}
        />
      )}
      <ContextMenu state={ctx} label={t('cockpit.chats.menu')} items={renaming ? [] : items} />
      {hold.peek}
      {confirmDialog}
      {choiceDialog}
    </li>
  );
}

/** A chat's storage (Relay copy + agent transcript) and whether it is over the Settings badge limit. */
function useChatSize(id: string): { bytes: number; heavy: boolean } | null {
  const q = useChatStorage();
  const c = q.data?.chats.find((x) => x.id === id);
  if (!c || !q.data) return null;
  return { bytes: c.bytes, heavy: c.bytes >= q.data.badgeBytes };
}

/** A name field in place: Enter or leaving it saves, Esc cancels. */
export function InlineName({
  initial,
  label,
  onDone,
}: {
  initial: string;
  label: string;
  onDone: (name: string | null) => void;
}) {
  const [v, setV] = useState(initial);
  const done = useRef(false);
  const finish = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(name);
  };
  return (
    <Input
      autoFocus
      aria-label={label}
      value={v}
      maxLength={120}
      onChange={(e) => setV(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(v.trim() || null);
        if (e.key === 'Escape') finish(null);
      }}
      onBlur={() => finish(v.trim() || null)}
      className="h-7 min-w-0 flex-1 px-2 text-sm"
    />
  );
}

function NewProjectDialog({
  open,
  home,
  onClose,
}: {
  open: boolean;
  home: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const create = useCreateProject();
  const pick = usePickChatFolder();
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'create' | 'existing'>('create');
  const [path, setPath] = useState('');
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName('');
    setPath('');
    setMode('create');
    setNote(null);
    create.reset();
  }, [open]);

  const canSubmit = name.trim().length > 0 && (mode === 'create' || path.trim().length > 0);
  const submit = () =>
    create.mutate(
      mode === 'create'
        ? { name: name.trim(), create: true }
        : { name: name.trim(), path: path.trim(), create: false },
      { onSuccess: onClose },
    );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('cockpit.chats.dialog.title')}</DialogTitle>
          <DialogDescription>{t('cockpit.chats.dialog.description')}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSubmit) submit();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="chat-project-name">{t('cockpit.chats.dialog.name')}</Label>
            <Input
              id="chat-project-name"
              autoFocus
              value={name}
              maxLength={60}
              placeholder={t('cockpit.chats.dialog.namePlaceholder')}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div role="radiogroup" className="grid gap-2">
            {(['create', 'existing'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                onClick={() => setMode(m)}
                className={cn(
                  'grid gap-0.5 rounded-surface border px-3 py-2 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  mode === m ? 'border-foreground/70 bg-card' : 'border-hairline hover:bg-card/60',
                )}
              >
                <span className="font-medium">{t(`cockpit.chats.dialog.${m}`)}</span>
                {m === 'create' && home && (
                  <span className="truncate font-mono text-2xs text-muted-foreground">
                    {t('cockpit.chats.dialog.createHint', { path: home })}
                  </span>
                )}
              </button>
            ))}
          </div>
          {mode === 'existing' && (
            <div className="grid gap-1.5">
              <Label htmlFor="chat-project-path">{t('cockpit.chats.dialog.pathLabel')}</Label>
              <div className="flex gap-2">
                <Input
                  id="chat-project-path"
                  value={path}
                  placeholder={t('cockpit.chats.dialog.pathPlaceholder')}
                  onChange={(e) => setPath(e.target.value)}
                  className="min-w-0 flex-1 font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={pick.isPending}
                  onClick={() =>
                    pick.mutate(
                      {},
                      {
                        onSuccess: (r) => {
                          if (r.status === 'picked') {
                            setPath(r.path);
                            setNote(null);
                            if (!name.trim()) {
                              setName(r.path.split(/[\\/]/).filter(Boolean).at(-1) ?? '');
                            }
                          } else if (r.status === 'unsupported') {
                            setNote(t('cockpit.chats.dialog.unsupported'));
                          }
                        },
                      },
                    )
                  }
                >
                  {pick.isPending ? <Spinner className="size-3.5" aria-hidden /> : null}
                  {t('cockpit.chats.dialog.pick')}
                </Button>
              </div>
              {pick.isPending && (
                <p className="text-2xs text-muted-foreground">
                  {t('cockpit.chats.dialog.picking')}
                </p>
              )}
              {note && <p className="text-2xs text-muted-foreground">{note}</p>}
              {pick.error && (
                <p className="text-2xs text-destructive">{describeError(pick.error)}</p>
              )}
            </div>
          )}
          {create.error && (
            <p className="text-sm text-destructive">{describeError(create.error)}</p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={!canSubmit || create.isPending}>
              {create.isPending && <Spinner className="size-4" aria-hidden />}
              {t('cockpit.chats.dialog.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
