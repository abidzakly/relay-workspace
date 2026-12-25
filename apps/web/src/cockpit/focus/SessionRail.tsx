import { PanelLeftClose, PanelLeftOpen, Plus, Rocket } from 'lucide-react';
import { LayoutGroup, motion } from 'motion/react';
import { Fragment, useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type CockpitSession, isConversationKind, type Workspace } from '@relay/shared';
import { isChat, useUpdateChat } from '@/lib/chatApi';
import { useSessionsLoad, type SessionView } from '@/lib/sessionApi';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';
import { ThemeToggle } from '@/components/ThemeToggle';
import { Helper, helperState } from '../Helper';
import { ChatList, InlineName } from '../ChatList';
import { isNamed, sessionLabel } from '../SessionDock';
import { isNaming, SessionName } from '../SessionName';
import { StartQueueTile } from '../StartQueue';
import { BulkBar } from '../BulkBar';
import { isPickClick, useSelection } from '../chatSelection';
import { RowMenu } from '../rowMenu';
import { applyQuery, DEFAULT_QUERY, isFlat } from '../listQuery';
import { ListToolbar } from '../ListToolbar';
import { useListFilter } from '../useListFilter';
import { useSessionMenu } from '../sessionMenu';
import { WS_DOT } from '../wsColors';
import { StatusDot } from '../StatusDot';
import { TaskCount } from '../TaskCount';
import { earlierParts, foldParts, partsOf, shownPartState } from '../sessionParts';
import {
  chainOpen,
  EarlierPartsToggle,
  PART_TONE,
  PartBadge,
  PartStateIcon,
  partWord,
  usePartsOpen,
} from '../PartPieces';

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
/** No workspace session picked (a stable empty list for the selection selector). */
const NONE: readonly string[] = [];

interface Group {
  key: string;
  title: string;
  dot: string | null;
  items: SessionView[];
}

/**
 * The Focus Cockpit's session list: the ones waiting for you first, then each workspace's sessions. The open one wears
 * a highlight that glides between rows. Folded, it keeps only the figures (and their badges).
 */
export function SessionRail({
  sessions,
  workspaces,
  active,
  onPick,
  onNew,
  onStartCard,
  onOpenChat,
  folded = false,
  onFold,
}: {
  sessions: readonly SessionView[];
  workspaces: readonly Workspace[];
  active: string | null;
  onPick: (s: SessionView) => void;
  onNew: () => void;
  onStartCard: () => void;
  /** Opens a chat (just started, or picked in the chat list). */
  onOpenChat: (s: Pick<CockpitSession, 'id' | 'workspaceId'>) => void;
  folded?: boolean;
  /** Unset in the phone drawer, which closes instead. */
  onFold?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const layoutGroup = useId();
  const wsOf = (id: string) => workspaces.find((w) => w.id === id);
  // An agent session renamed in place (double-click); the same call renames a chat.
  const [renaming, setRenaming] = useState<string | null>(null);
  const rename = useUpdateChat();
  // Workspace sessions picked for a bulk action (chats are picked in ChatList).
  const picked = useSelection((x) => (x.scope === 'work' ? x.ids : NONE));
  const pick = useSelection((x) => x.pick);
  const setAll = useSelection((x) => x.setAll);
  const clearPicked = useSelection((x) => x.clear);
  const renameAsked = useSelection((x) => x.renaming);
  useEffect(() => {
    if (!renameAsked || !sessions.some((s) => s.id === renameAsked && !isChat(s))) return;
    setRenaming(renameAsked);
    useSelection.getState().rename(null);
  }, [renameAsked, sessions]);

  // Chats have their own list (pinned, projects); folded, they keep a group of figures.
  const chats = sessions.filter(isChat);
  const allWork = sessions.filter((s) => !isChat(s));
  const load = useSessionsLoad();
  // The toolbar's search, filters and sort; folded, the rail keeps every figure.
  const filter = useListFilter('cockpit', sessions, workspaces);
  const q = folded ? DEFAULT_QUERY : filter.q;
  const work = applyQuery(allWork, q, (s) => ({
    label: sessionLabel(s, sessions, t),
    placeName: filter.placeName(s),
    hits: filter.hits,
  }));
  const flat = isFlat(q);
  // The parts of each piece of work: grouped, the live part stands for them and the earlier ones fold under it;
  // a search lists every matching part on its own.
  const parts = partsOf(sessions);
  const partsOpenMap = usePartsOpen((x) => x.open);
  const togglePart = usePartsOpen((x) => x.toggle);
  const rows = flat ? work : foldParts(work, parts);
  const needs = flat ? [] : rows.filter((s) => helperState(s) === 'needs-you');
  const groups: Group[] = [];
  if (flat && work.length > 0) {
    groups.push({
      key: 'results',
      title: t('cockpit.listQuery.sessionResults', { count: work.length }),
      dot: null,
      items: work,
    });
  }
  if (needs.length > 0) {
    groups.push({ key: 'needs', title: t('cockpit.focus.needsYou'), dot: null, items: needs });
  }
  if (folded && chats.length > 0) {
    groups.push({ key: 'chats', title: t('cockpit.chats.title'), dot: null, items: chats });
  }
  for (const s of flat ? [] : rows) {
    if (needs.includes(s)) continue;
    let g = groups.find((x) => x.key === s.workspaceId);
    if (!g) {
      const ws = wsOf(s.workspaceId);
      g = {
        key: s.workspaceId,
        title: ws?.name ?? t('cockpit.workspace.removed'),
        dot: ws ? WS_DOT[ws.color] : null,
        items: [],
      };
      groups.push(g);
    }
    g.items.push(s);
  }

  const foldHint = t('cockpit.focus.shortcut', { keys: IS_MAC ? '⌘\\' : 'Ctrl+\\' });
  // Workspace sessions in the order the rail shows them, for Shift-click ranges.
  const earlierOf = (s: SessionView): SessionView[] => {
    if (flat || folded || isChat(s)) return [];
    const info = parts.get(s.id);
    return info && chainOpen(info, active, partsOpenMap).open ? earlierParts(s, parts) : [];
  };
  const workOrder = groups.flatMap((g) =>
    g.items.filter((s) => !isChat(s)).flatMap((s) => [s.id, ...earlierOf(s).map((p) => p.id)]),
  );
  // A workspace session's menu: its "…" on hover, or a right-click on the row (chats have their own, in ChatList).
  const sessionMenu = useSessionMenu((s) => sessionLabel(s, sessions, t), {
    onRename: (s) => setRenaming(s.id),
    onOpen: onPick,
    onSelect: (s) => pick(s.id, 'work', { shiftKey: false }, workOrder),
  });

  const renderRow = (s: SessionView, child: boolean) => {
    const on = s.id === active;
    const state = helperState(s);
    const label = sessionLabel(s, sessions, t);
    // A moved-on or ended part says so in place of the helper's word; a paused one reads as idle.
    const ps = isConversationKind(s.kind) ? shownPartState(s) : 'active';
    const word = ps === 'active' ? t(`cockpit.helper.${state}`) : partWord(t, ps, s, parts);
    // A named agent still says which engine runs it, next to what it is doing.
    const said =
      isNamed(s) && isConversationKind(s.kind) && ps !== 'moved'
        ? `${t(`cockpit.kind.${s.kind}`)} · ${word}`
        : word;
    const info = parts.get(s.id);
    // One flat list of matches: each row says its workspace.
    const where = flat ? filter.placeName(s) : null;
    const status = where ? `${said} · ${where}` : said;
    const snippet = q.messages ? filter.snippets?.get(s.id) : undefined;
    if (renaming === s.id && !folded) {
      return (
        <li key={s.id} className="flex items-center gap-2.5 px-2.5 py-1.5">
          <Helper session={s} size="md" showWord={false} />
          <InlineName
            initial={label}
            label={t('cockpit.dock.rename')}
            onDone={(name) => {
              setRenaming(null);
              if (name && name !== label) {
                rename.mutate({ id: s.id, patch: { title: name } });
              }
            }}
          />
        </li>
      );
    }
    return (
      <li
        key={s.id}
        className="group/work relative"
        onContextMenu={isChat(s) ? undefined : (e) => sessionMenu.onContextMenu(e, s)}
      >
        <button
          type="button"
          onClick={(e) => {
            // Folded, the chats' figures share the rail; only workspace sessions are picked here.
            if (!folded && !isChat(s) && isPickClick(e)) {
              e.preventDefault();
              pick(s.id, 'work', e, workOrder);
              return;
            }
            clearPicked();
            onPick(s);
          }}
          onDoubleClick={(e) => {
            if (!folded && !isPickClick(e) && isConversationKind(s.kind)) {
              setRenaming(s.id);
            }
          }}
          aria-current={on ? 'page' : undefined}
          title={
            folded
              ? `${label} · ${word}`
              : isConversationKind(s.kind)
                ? `${label} · ${t('cockpit.dock.renameHint')}`
                : label
          }
          className={cn(
            'group relative flex w-full items-center gap-2.5 rounded-control text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            folded ? 'h-10 justify-center' : child ? 'px-2 py-1.5' : 'px-2.5 py-2',
            on ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            !on && PART_TONE[ps],
            picked.includes(s.id) &&
              'bg-primary/10 text-foreground ring-1 ring-primary/30 select-none',
          )}
        >
          {picked.includes(s.id) && <span className="sr-only">{t('cockpit.bulk.picked')}</span>}
          {on ? (
            <motion.span
              layoutId="rail-active"
              transition={reduced ? { duration: 0 } : SPRING.settle}
              className="absolute inset-0 rounded-control bg-card shadow-rest"
              aria-hidden
            />
          ) : (
            <span
              aria-hidden
              className="absolute inset-0 rounded-control opacity-0 transition-opacity group-hover:bg-card/60 group-hover:opacity-100"
            />
          )}
          <span className="relative">
            {ps === 'active' ? (
              <>
                <Helper session={s} size="md" showWord={false} />
                {(state === 'needs-you' || state === 'done') && (
                  <StatusDot state={state} badge className="absolute -top-1 -right-1.5" />
                )}
              </>
            ) : (
              <span className="grid h-5 w-4 place-items-center">
                <PartStateIcon state={ps} className="size-3.5" />
              </span>
            )}
          </span>
          {!folded && (
            <span className="relative grid min-w-0 flex-1">
              <span className="flex min-w-0 items-center gap-1.5">
                <SessionName
                  className={cn(
                    'min-w-0 flex-1',
                    child ? 'text-xs' : 'text-sm',
                    state === 'needs-you' && ps === 'active' ? 'font-semibold' : 'font-medium',
                  )}
                  title={label}
                  naming={isNaming(s)}
                />
                <PartBadge info={info} />
              </span>
              <span
                className={cn(
                  'truncate text-2xs',
                  ps !== 'active'
                    ? 'text-muted-foreground'
                    : state === 'needs-you'
                      ? 'font-semibold text-emphasis'
                      : state === 'done'
                        ? 'font-medium text-moss'
                        : 'text-muted-foreground',
                )}
              >
                {status}
              </span>
              {snippet && (
                <span className="line-clamp-2 text-2xs text-muted-foreground">{snippet}</span>
              )}
            </span>
          )}
          {!folded && <TaskCount tasks={s.tasks} className="relative" />}
          {state === 'needs-you' && <span className="sr-only">{t('cockpit.dock.needsYou')}</span>}
        </button>
        {!folded && !isChat(s) && (
          <RowMenu
            label={t('cockpit.sessionMenu.label')}
            className="absolute top-1/2 right-1 -translate-y-1/2 bg-card/90 opacity-0 group-focus-within/work:opacity-100 group-hover/work:opacity-100"
            items={sessionMenu.itemsFor(s)}
          />
        )}
      </li>
    );
  };

  return (
    <nav aria-label={t('cockpit.focus.rail')} className="flex h-full min-h-0 flex-col">
      <div
        className={cn('flex h-12 shrink-0 items-center gap-2', folded ? 'justify-center' : 'px-4')}
      >
        {!folded && (
          <span className="min-w-0 flex-1 truncate type-micro text-muted-foreground">
            {t('cockpit.focus.rail')}
          </span>
        )}
        {onFold && (
          <button
            type="button"
            onClick={onFold}
            aria-label={folded ? t('cockpit.focus.expand') : t('cockpit.focus.collapse')}
            title={`${folded ? t('cockpit.focus.expand') : t('cockpit.focus.collapse')} · ${foldHint}`}
            aria-expanded={!folded}
            className="grid size-8 place-items-center rounded-control text-muted-foreground transition-colors hover:bg-card/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {folded ? (
              <PanelLeftOpen className="size-4" aria-hidden />
            ) : (
              <PanelLeftClose className="size-4" aria-hidden />
            )}
          </button>
        )}
      </div>

      {!folded && (
        <ListToolbar
          queryKey="cockpit"
          places={filter.places}
          kinds={filter.kinds}
          search={filter.search}
          className="shrink-0 px-3 pb-2"
        />
      )}

      <LayoutGroup id={layoutGroup}>
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2 pb-2 [scrollbar-width:thin]">
          {!folded && (
            <ChatList sessions={sessions} active={active} onOpen={onOpenChat} filter={filter} />
          )}
          {/* While loading or failed, the chat list above shows it: one loader, one error. */}
          {work.length === 0 && !folded && !load.loading && !load.error && (
            <p className="px-2 py-3 text-xs text-muted-foreground">
              {allWork.length > 0 ? t('cockpit.listQuery.noSessionMatch') : t('cockpit.dock.empty')}
            </p>
          )}
          {groups.map((g) => (
            <section key={g.key} className="group/rail-group grid gap-0.5 pt-2 first:pt-0">
              {!folded && (
                <h3
                  className={cn(
                    'flex items-center gap-1.5 px-2 pb-1 text-2xs font-medium',
                    g.key === 'needs' ? 'text-emphasis' : 'text-muted-foreground',
                  )}
                >
                  {g.dot && <span aria-hidden className={cn('size-1.5 rounded-full', g.dot)} />}
                  <span className="min-w-0 flex-1 truncate">{g.title}</span>
                  {g.key !== 'chats' && g.items.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setAll(
                          g.items.map((s) => s.id),
                          'work',
                        )
                      }
                      className="shrink-0 rounded-control px-1 font-normal text-muted-foreground opacity-0 group-hover/rail-group:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      {t('cockpit.bulk.selectAll')}
                    </button>
                  )}
                </h3>
              )}
              {folded && g !== groups[0] && (
                <span aria-hidden className="mx-auto my-1 h-px w-6 bg-hairline" />
              )}
              <ul className="grid gap-0.5">
                {g.items.map((top) => {
                  const info = parts.get(top.id);
                  const earlier =
                    flat || folded || isChat(top) || !info ? [] : earlierParts(top, parts);
                  const chain =
                    info && earlier.length > 0 ? chainOpen(info, active, partsOpenMap) : null;
                  return (
                    <Fragment key={top.id}>
                      {renderRow(top, false)}
                      {chain && (
                        <li className="pl-9">
                          <EarlierPartsToggle
                            count={earlier.length}
                            open={chain.open}
                            onToggle={() => togglePart(chain.key, chain.open)}
                          />
                        </li>
                      )}
                      {chain?.open && (
                        <li>
                          <ul className="ml-4 grid gap-0.5 border-l border-hairline pl-1.5">
                            {earlier.map((p) => renderRow(p, true))}
                          </ul>
                        </li>
                      )}
                    </Fragment>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </LayoutGroup>

      {!folded && <BulkBar sessions={sessions} />}
      {sessionMenu.menu}

      <div
        className={cn(
          'grid shrink-0 gap-1 border-t border-hairline p-2',
          folded ? 'justify-items-center' : 'grid-cols-[1fr_auto_auto] items-center',
        )}
      >
        <button
          type="button"
          onClick={onNew}
          aria-label={t('cockpit.dock.newSession')}
          data-tour="cockpit-new"
          title={t('cockpit.dock.newSession')}
          className={cn(
            'flex h-9 items-center gap-2 rounded-control text-sm text-muted-foreground transition-colors hover:bg-card/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            folded ? 'w-9 justify-center' : 'px-2.5',
          )}
        >
          <Plus className="size-4 shrink-0" aria-hidden />
          {!folded && <span className="truncate">{t('cockpit.dock.newSession')}</span>}
        </button>
        {/* The Focus Cockpit hides the floating theme pill, so its rail carries the toggle. */}
        <ThemeToggle iconOnly={folded} />
        <button
          type="button"
          onClick={onStartCard}
          aria-label={t('cockpit.dock.startCard')}
          title={t('cockpit.dock.startCard')}
          className="grid size-9 place-items-center rounded-control text-muted-foreground transition-colors hover:bg-card/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Rocket className="size-4" aria-hidden />
        </button>
        <StartQueueTile align="start" className={folded ? 'w-9' : 'col-span-3'} />
      </div>
    </nav>
  );
}
