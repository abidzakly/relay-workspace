import { MessagesSquare, Plus, Rocket } from 'lucide-react';
import { motion } from 'motion/react';
import { useState } from 'react';
import { useReducedMotion } from '@/workspace/useMedia';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { isConversationKind, type Workspace } from '@relay/shared';
import { isChat, useUpdateChat } from '@/lib/chatApi';
import { useSessionsLoad, type SessionView } from '@/lib/sessionApi';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { chatTitle, InlineName } from './ChatList';
import { useSessionMenu } from './sessionMenu';
import { isNaming, SessionName } from './SessionName';
import { Helper, helperState } from './Helper';
import { SessionsLoadError, SessionsLoading } from './SessionsLoading';
import { TaskCount } from './TaskCount';
import { ContextMeter } from './ContextMeter';
import { StartQueueTile } from './StartQueue';
import { WS_DOT } from './wsColors';
import { baseTitle, foldParts, partsOf, shownPartState } from './sessionParts';
import { PART_TONE, PartStateIcon, partWord } from './PartPieces';

/** Whether the session's name says what it works on (a card, or a name from AI or by hand), not just its engine. */
export const isNamed = (s: SessionView): boolean =>
  Boolean(s.cardId || s.titleSource || s.chat?.titleSource);

/**
 * A card's session reads as its card, an agent named from its first message (or by hand) by that name. A new agent
 * waiting for its name reads "Claude · new"; anything else is numbered per workspace and kind: "Terminal 1".
 */
export function sessionLabel(
  s: SessionView,
  sessions: readonly SessionView[],
  t: TFunction,
): string {
  if (s.cardId) return baseTitle(s.title);
  if (s.chat) return chatTitle(s, t('cockpit.chats.untitled'));
  if (s.titleSource) return baseTitle(s.title);
  if (isConversationKind(s.kind) && s.lastOutputAt === null) {
    return t('cockpit.dock.unnamed', { engine: t(`cockpit.kind.${s.kind}`) });
  }
  const same = sessions
    .filter((x) => x.workspaceId === s.workspaceId && x.kind === s.kind)
    .sort((a, b) => a.startedAt - b.startedAt);
  return `${t(`cockpit.kind.${s.kind}`)} ${same.indexOf(s) + 1}`;
}

/**
 * Every session as a helper in one dock under the focus sheet: its figure shows what it is doing, a badge marks the
 * ones waiting for you, and the open one stands lifted. Queued card starts sit in one tile after them. New session and Start card sit at the dock's end.
 */
export function SessionDock({
  sessions,
  workspaces,
  active,
  onPick,
  onNew,
  onStartCard,
  onChats,
  compact = false,
}: {
  sessions: readonly SessionView[];
  workspaces: readonly Workspace[];
  active: string | null;
  onPick: (s: SessionView) => void;
  onNew: () => void;
  onStartCard: () => void;
  /** Opens the chats and projects list. */
  onChats?: () => void;
  /** A session is open in the sheet: smaller figures and no state word, so the chat keeps the height. */
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const wsOf = (id: string) => workspaces.find((w) => w.id === id);
  const label = (s: SessionView) => sessionLabel(s, sessions, t);
  const parts = partsOf(sessions);
  const load = useSessionsLoad();
  // A workspace session's menu on a right-click (chats have theirs in the Chats list); Rename opens a field in the tile.
  const [renaming, setRenaming] = useState<string | null>(null);
  const rename = useUpdateChat();
  const sessionMenu = useSessionMenu(label, {
    onRename: (s) => setRenaming(s.id),
    onOpen: onPick,
  });
  return (
    <nav
      aria-label={t('cockpit.dock.label')}
      className="glass mx-auto flex max-w-full min-w-0 shrink-0 items-stretch gap-1 rounded-sheet p-1 md:p-1.5"
    >
      <ul className="flex min-w-0 items-stretch gap-1 overflow-x-auto [scrollbar-width:none]">
        {sessions.length === 0 &&
          (load.loading ? (
            <li className="grid">
              <SessionsLoading variant="dock" />
            </li>
          ) : load.error ? (
            <li className="grid place-items-center">
              <SessionsLoadError error={load.error} onRetry={load.retry} compact />
            </li>
          ) : (
            <li className="grid place-items-center px-4 text-xs text-muted-foreground">
              {t('cockpit.dock.empty')}
            </li>
          ))}
        {/* One figure per piece of work (its live part); the earlier parts open from its header. */}
        {foldParts(sessions, parts).map((s) => {
          const on = s.id === active;
          const ps = isConversationKind(s.kind) ? shownPartState(s) : 'active';
          const info = parts.get(s.id);
          const badge =
            info && info.total > 1
              ? ` · ${t('cockpit.parts.badge', { n: info.n, total: info.total })}`
              : '';
          const ws = wsOf(s.workspaceId);
          const needs = helperState(s) === 'needs-you';
          if (renaming === s.id) {
            return (
              <li
                key={s.id}
                className="grid w-28 shrink-0 content-center gap-1 rounded-surface bg-card px-1.5 py-1 sm:w-32 md:w-36"
              >
                <Helper session={s} size="md" showWord={false} />
                <InlineName
                  initial={label(s)}
                  label={t('cockpit.dock.rename')}
                  onDone={(name) => {
                    setRenaming(null);
                    if (name && name !== label(s)) {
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
              className="shrink-0"
              onContextMenu={isChat(s) ? undefined : (e) => sessionMenu.onContextMenu(e, s)}
            >
              <motion.button
                type="button"
                onClick={() => onPick(s)}
                aria-current={on ? 'page' : undefined}
                title={
                  (s.chat
                    ? label(s)
                    : `${label(s)} · ${ws?.name ?? t('cockpit.workspace.removed')}`) + badge
                }
                animate={{ y: on ? -3 : 0 }}
                transition={reduced ? { duration: 0 } : SPRING.settle}
                className={cn(
                  'relative grid w-20 justify-items-center gap-0.5 rounded-surface px-1.5 pt-1 pb-1 text-center sm:w-24 md:w-28',
                  !compact && 'md:pt-1.5 [@media(max-height:760px)]:pt-1',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  on
                    ? 'bg-card text-foreground shadow-rest'
                    : 'text-muted-foreground hover:bg-card/60 hover:text-foreground',
                  !on && PART_TONE[ps],
                )}
              >
                {needs && (
                  <span className="absolute top-1 right-2 rounded-full bg-emphasis px-1.5 text-micro font-semibold text-background">
                    <span className="sr-only">{t('cockpit.dock.needsYou')}</span>
                    <span aria-hidden>!</span>
                  </span>
                )}
                {ps === 'active' ? (
                  <Helper session={s} size={compact ? 'md' : 'lg'} showWord={false} />
                ) : (
                  <span className={cn('grid place-items-center', compact ? 'h-5 w-4' : 'h-7 w-6')}>
                    <PartStateIcon state={ps} className="size-4" />
                  </span>
                )}
                <span className="flex w-full min-w-0 items-center justify-center gap-1 text-2xs font-medium">
                  {ws && (
                    <span
                      aria-hidden
                      className={cn('size-1.5 shrink-0 rounded-full', WS_DOT[ws.color])}
                    />
                  )}
                  <SessionName className="min-w-0 flex-1" title={label(s)} naming={isNaming(s)} />
                </span>
                <span
                  className={cn(
                    'text-micro max-md:hidden [@media(max-height:760px)]:hidden',
                    compact && 'hidden',
                    needs ? 'font-semibold text-emphasis' : 'text-muted-foreground',
                  )}
                >
                  {ps === 'active'
                    ? t(`cockpit.helper.${helperState(s)}`)
                    : partWord(t, ps, s, parts)}
                  {s.tasks && <TaskCount tasks={s.tasks} className="ml-1 text-micro font-normal" />}
                  <ContextMeter usage={s.context} compact className="ml-1" />
                </span>
              </motion.button>
            </li>
          );
        })}
      </ul>
      {sessionMenu.menu}
      <StartQueueTile />
      <span aria-hidden className="my-2 w-px shrink-0 bg-hairline" />
      {onChats && (
        <button
          type="button"
          onClick={onChats}
          aria-label={t('cockpit.chats.open')}
          title={t('cockpit.chats.open')}
          className="grid w-10 shrink-0 md:w-12 place-items-center rounded-surface text-muted-foreground hover:bg-card/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <MessagesSquare className="size-5" aria-hidden />
        </button>
      )}
      <button
        type="button"
        onClick={onNew}
        aria-label={t('cockpit.dock.newSession')}
        data-tour="cockpit-new"
        title={t('cockpit.dock.newSession')}
        className="grid w-10 shrink-0 md:w-12 place-items-center rounded-surface text-muted-foreground hover:bg-card/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <Plus className="size-5" aria-hidden />
      </button>
      <button
        type="button"
        onClick={onStartCard}
        aria-label={t('cockpit.dock.startCard')}
        title={t('cockpit.dock.startCard')}
        className="grid w-10 shrink-0 md:w-12 place-items-center rounded-surface text-muted-foreground hover:bg-card/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <Rocket className="size-5" aria-hidden />
      </button>
    </nav>
  );
}
