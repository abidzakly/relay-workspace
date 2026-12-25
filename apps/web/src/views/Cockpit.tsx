import {
  Bot,
  Folder,
  FolderTree,
  Layers,
  MessageSquare,
  PanelLeft,
  Play,
  Plus,
  SquareTerminal,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useReducedMotion } from '@/workspace/useMedia';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Link, useSearchParams } from 'react-router';
import {
  AGENT_LABELS,
  benchPath,
  CHAT_WORKSPACE_ID,
  ENGINE_CAPS,
  isConversationKind,
  type SessionKind,
  type Workspace,
} from '@relay/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { describeError } from '@/lib/api';
import { useRemoveWorkspace, useWorkspaces } from '@/lib/cockpitApi';
import { useSessions, useStartSession, type SessionView } from '@/lib/sessionApi';
import { CHAT_START_MODE, isChat, useChatConfig, useStartChat } from '@/lib/chatApi';
import { FilteredChatList } from '@/cockpit/FilteredChatList';
import { isBenchPath, readBenchReturns, rememberBenchReturn } from '@/lib/benchReturn';
import { useInstalledAgents } from '@/lib/agentPicker';
import { cn } from '@/lib/utils';
import { SPRING } from '@/lib/motion/presets';
import { AgentView } from '@/cockpit/AgentView';
import { WebRunLog } from '@/cockpit/WebRunLog';
import { ConversationView } from '@/cockpit/ConversationView';
import { ChatDraft, parseDraftParam } from '@/cockpit/ChatDraft';
import { FilesView } from '@/cockpit/FilesView';
import { SessionsLoadError, SessionsLoading } from '@/cockpit/SessionsLoading';
import { ReviewView } from '@/cockpit/ReviewView';
import { RunView } from '@/cockpit/RunView';
import { AttentionPanel } from '@/cockpit/AttentionPanel';
import { Helper, helperState, useFinishedSessionReward } from '@/cockpit/Helper';
import { useMarkSeen } from '@/cockpit/useMarkSeen';
import { SessionDock, sessionLabel } from '@/cockpit/SessionDock';
import { isNaming, SessionName } from '@/cockpit/SessionName';
import { PartSwitch } from '@/cockpit/PartSwitch';
import { PartStatus } from '@/cockpit/PartPieces';
import { shownPartState } from '@/cockpit/sessionParts';
import { BulkBar } from '@/cockpit/BulkBar';
import { StartCardDialog } from '@/cockpit/StartCardDialog';
import { orderWorkspaces } from '@/cockpit/orderWorkspaces';
import { WorkspaceMenu } from '@/cockpit/WorkspaceMenu';
import { useFitHeight } from '@/cockpit/useFitHeight';
import { FocusFrame } from '@/cockpit/focus/FocusFrame';
import { useCockpitLayout } from '@/store/cockpitLayout';
import { WS_RING } from '@/cockpit/wsColors';
import { RepoMark } from '@/components/RepoMark';
import { PageTitle } from '@/components/PageTitle';
import '@/cockpit/cockpit.css';
import { Spinner } from '@/components/loading';

/**
 * Mobile Dev Cockpit as one focus sheet and a helper dock. The sheet's header holds the workspace switch, the open
 * session and the Agent · Review · Run · Terminal · Files switch; the dock under it holds every session, so moving
 * between agents is one tap on desk and phone alike. Sessions live on this computer: closing the page (or locking
 * the phone) leaves them running.
 */

const TABS = [
  { id: 'agent', icon: Bot },
  { id: 'review', icon: Layers },
  { id: 'run', icon: Play },
  { id: 'terminal', icon: SquareTerminal },
  { id: 'files', icon: FolderTree },
] as const;
type TabId = (typeof TABS)[number]['id'];

function NewSession({
  open,
  onClose,
  workspaces,
  initialWs,
  onStarted,
}: {
  open: boolean;
  onClose: () => void;
  workspaces: Workspace[];
  initialWs: string | null;
  onStarted: (id: string, ws: string, kind: SessionKind) => void;
}) {
  const { t } = useTranslation();
  const start = useStartSession();
  const startChat = useStartChat();
  const chatConfig = useChatConfig();
  const chatsOn = chatConfig.data?.supported ?? false;
  // '' = a repo workspace below; 'chat' = a plain chat; 'chat:<id>' = a chat in that project.
  const [chatTarget, setChatTarget] = useState<string>(workspaces.length === 0 ? 'chat' : '');
  // "Agent may edit Figma" for a new chat; only engines with MCP tools (Claude) get the edit tools.
  const [figmaWrite, setFigmaWrite] = useState(false);
  const [ws, setWs] = useState(initialWs ?? workspaces[0]?.id ?? '');
  useEffect(() => setWs(initialWs ?? workspaces[0]?.id ?? ''), [initialWs, workspaces]);
  // The installed coding agents (Settings > AI shows how to add the others), then a plain shell.
  const agents = useInstalledAgents();
  const kinds: { kind: SessionKind; label: string; hint: string; icon: typeof Bot }[] = [
    ...agents.map((kind) => ({
      kind,
      label: AGENT_LABELS[kind],
      hint: kind === 'claude' ? 'plan first' : 'plan first, chat',
      icon: Bot,
    })),
    { kind: 'shell', label: 'Shell', hint: 'zsh -l', icon: SquareTerminal },
  ];
  const chatProjects = chatConfig.data?.projects ?? [];
  const inChat = chatsOn && chatTarget !== '';
  const shownKinds = inChat ? kinds.filter((k) => isConversationKind(k.kind)) : kinds;
  const pending = start.isPending || startChat.isPending;
  const chip = (on: boolean) =>
    cn(
      'flex max-w-full min-w-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm',
      on && 'ring-2 ring-foreground/60',
    );
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent variant="sheet" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New session</DialogTitle>
          {chatsOn && chatConfig.data && (
            <DialogDescription>
              {t('cockpit.chats.pick.plainHint', { path: chatConfig.data.home })}
            </DialogDescription>
          )}
        </DialogHeader>
        {chatsOn && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setChatTarget('chat')}
              className={chip(chatTarget === 'chat')}
            >
              <MessageSquare className="size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 truncate">{t('cockpit.chats.pick.plain')}</span>
            </button>
            {chatProjects.map((p) => (
              <button
                key={p.id}
                type="button"
                title={t('cockpit.chats.folderOf', { path: p.path })}
                onClick={() => setChatTarget(`chat:${p.id}`)}
                className={chip(chatTarget === `chat:${p.id}`)}
              >
                <Folder className="size-3.5 shrink-0" aria-hidden />
                <span className="min-w-0 truncate">{p.name}</span>
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {workspaces.map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => {
                setWs(w.id);
                setChatTarget('');
              }}
              className={cn(
                'flex max-w-full min-w-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm',
                !inChat && ws === w.id && cn('ring-2', WS_RING[w.color]),
              )}
            >
              <RepoMark color={w.color} />
              <span className="min-w-0 truncate">{w.name}</span>
            </button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))]">
          {shownKinds.map((k) => (
            <Button
              key={k.kind}
              variant="outline"
              className="h-auto min-h-20 min-w-0 flex-col gap-1 rounded-surface px-2 py-3 text-center whitespace-normal"
              disabled={(!inChat && !ws) || pending}
              onClick={() =>
                inChat && isConversationKind(k.kind)
                  ? startChat.mutate(
                      {
                        kind: k.kind,
                        mode: CHAT_START_MODE,
                        ...(chatTarget.startsWith('chat:')
                          ? { projectId: chatTarget.slice(5) }
                          : {}),
                        ...(figmaWrite && ENGINE_CAPS[k.kind].mcp ? { figmaWrite: true } : {}),
                      },
                      {
                        onSuccess: (s) => {
                          onStarted(s.id, s.workspaceId, k.kind);
                          onClose();
                        },
                      },
                    )
                  : start.mutate(
                      {
                        workspaceId: ws,
                        kind: k.kind,
                      },
                      {
                        onSuccess: (s) => {
                          onStarted(s.id, ws, k.kind);
                          onClose();
                        },
                      },
                    )
              }
            >
              <k.icon className="size-5" />
              <span className="text-sm">{k.label}</span>
              <span className="max-w-full font-mono text-micro text-balance break-words text-muted-foreground">
                {k.hint}
              </span>
            </Button>
          ))}
        </div>
        {inChat && (
          <label className="flex items-start gap-2 text-xs">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={figmaWrite}
              disabled={startChat.isPending}
              onChange={(e) => setFigmaWrite(e.target.checked)}
            />
            <span className="grid gap-0.5">
              <span className="font-medium text-foreground">{t('cockpit.brief.figmaWrite')}</span>
              <span className="text-muted-foreground">
                {t('cockpit.chats.pick.figmaWriteHint')}
              </span>
            </span>
          </label>
        )}
        {pending && <Spinner className="size-4" />}
        {start.error && <p className="text-sm text-destructive">{describeError(start.error)}</p>}
        {startChat.error && (
          <p className="text-sm text-destructive">{describeError(startChat.error)}</p>
        )}
      </DialogContent>
    </Dialog>
  );
}

const NO_SESSIONS: SessionView[] = [];

export function Cockpit() {
  const { t } = useTranslation();
  const { confirm, confirmDialog } = useConfirm();
  const reduced = useReducedMotion();
  const focus = useCockpitLayout((s) => s.layout === 'focus');
  const setLayout = useCockpitLayout((s) => s.setLayout);
  const fit = useFitHeight<HTMLDivElement>({ edge: focus });
  const [params, setParams] = useSearchParams();
  const wsQ = useWorkspaces();
  const sessionsQ = useSessions();
  const chatsQ = useChatConfig();
  const [picker, setPicker] = useState(false);
  const [chatsOpen, setChatsOpen] = useState(false);
  const [startCard, setStartCard] = useState(false);
  // The Board's "Start with agent": the card is already chosen, the base branch is still asked for.
  const startCardId = params.get('startCard');
  // Each repo workspace, followed by the worktrees made from it for bulk starts.
  const workspaces = useMemo(() => orderWorkspaces(wsQ.data ?? []), [wsQ.data]);
  const removeWs = useRemoveWorkspace();
  const sessions = sessionsQ.data ?? NO_SESSIONS;
  useFinishedSessionReward(sessionsQ.data ?? NO_SESSIONS);

  const sessionParam = params.get('session');
  const returnTo = useSessionReturnTo(sessionParam, params.get('returnTo'));
  const fromSession = sessions.find((s) => s.id === sessionParam);
  // The session decides its workspace: a stale `ws` in a link must not hide the session it names.
  const wsId =
    fromSession?.workspaceId ??
    params.get('ws') ??
    workspaces[0]?.id ??
    sessions.find(isChat)?.workspaceId ??
    null;
  const ws = workspaces.find((w) => w.id === wsId) ?? null;
  const tab =
    (params.get('tab') as TabId | null) ??
    (fromSession?.kind === 'shell' || fromSession?.kind === 'web' ? 'terminal' : 'agent');
  const set = (patch: Record<string, string | null>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) {
          if (v === null) next.delete(k);
          else next.set(k, v);
        }
        return next;
      },
      { replace: true },
    );

  const inWs = useMemo(() => sessions.filter((s) => s.workspaceId === wsId), [sessions, wsId]);
  const tabSessions = useMemo(
    () =>
      inWs.filter((s) =>
        tab === 'agent'
          ? isConversationKind(s.kind)
          : tab === 'terminal'
            ? // A web dev server is a terminal too: its log, with input.
              s.kind === 'shell' || s.kind === 'web'
            : false,
      ),
    [inWs, tab],
  );
  // A new chat not sent yet: its empty page, no session behind it. With no chat left, chats open on one.
  const draft =
    parseDraftParam(sessionParam) ??
    (wsId === CHAT_WORKSPACE_ID &&
    tab === 'agent' &&
    sessionsQ.isSuccess &&
    tabSessions.length === 0
      ? { projectId: null }
      : undefined);
  const active = draft
    ? null
    : (tabSessions.find((s) => s.id === sessionParam) ??
      tabSessions.find((s) => s.state !== 'exited') ??
      tabSessions.at(-1) ??
      null);
  // The open agent's finished turn counts as seen: it turns idle and sends no "finished" notice.
  useMarkSeen(tab === 'agent' || tab === 'terminal' ? active : null);
  // Every session in the dock, newest work first: agents started from the Board sit side by side, wherever their
  // worktree is. Ended sessions that cannot resume go last.
  const allSessions = useMemo(
    () =>
      [...sessions].sort(
        (a, b) =>
          Number(a.state === 'exited' && !a.restorable) -
            Number(b.state === 'exited' && !b.restorable) || b.startedAt - a.startedAt,
      ),
    [sessions],
  );
  // A worktree made for a card reads as that card.
  const cardTitleIn = (id: string) =>
    sessions.filter((s) => s.workspaceId === id && s.cardId).at(-1)?.title ?? null;
  const openChat = (s: Pick<SessionView, 'id' | 'workspaceId'>) =>
    set({ ws: s.workspaceId, session: s.id, tab: 'agent' });
  const pickSession = (s: SessionView) =>
    set({
      ws: s.workspaceId,
      session: s.id,
      tab:
        s.kind === 'shell' || s.kind === 'web'
          ? 'terminal'
          : s.kind === 'flutter'
            ? 'run'
            : 'agent',
    });
  const liveIn = (id: string) => sessions.some((x) => x.workspaceId === id && x.state !== 'exited');
  const waitingCount = (id: string) =>
    sessions.filter((s) => s.workspaceId === id && helperState(s) === 'needs-you').length;
  const removeWorktree = async (w: Workspace) => {
    const ok = await confirm({
      title: t('cockpit.workspace.removeWorktree', { name: w.name }),
      description: t('cockpit.workspace.removeConfirm', { name: w.name }),
      confirmLabel: t('cockpit.workspace.removeAction'),
      destructive: true,
    });
    if (!ok) return;
    if (w.id === wsId) set({ ws: w.parentId, session: null });
    removeWs.mutate(w.id);
  };

  if (wsQ.isPending) {
    return (
      <div className="grid h-[60dvh] place-items-center">
        <Spinner className="size-6" />
      </div>
    );
  }
  if (wsQ.error) {
    return (
      <Alert variant="destructive">
        <AlertTitle>{t('cockpit.load.failed')}</AlertTitle>
        <AlertDescription>{describeError(wsQ.error)}</AlertDescription>
      </Alert>
    );
  }
  // No repo workspace: chats still work (any folder), so only an old host agent leaves nothing to show.
  if (workspaces.length === 0 && sessions.length === 0 && chatsQ.data && !chatsQ.data.supported) {
    return (
      <div className="mx-auto grid max-w-md gap-3 p-6 text-center">
        <PageTitle>{t('cockpit.title')}</PageTitle>
        <p className="text-sm text-muted-foreground">{t('cockpit.load.noWorkspace')}</p>
        <Button asChild>
          <Link to="/settings#workspaces">{t('cockpit.workspace.add')}</Link>
        </Button>
      </div>
    );
  }

  const sessionTab = tab === 'agent' || tab === 'terminal';
  // A chat has no repo: only the chat itself, no Review / Run / Terminal / Files.
  const chatOpen = !!draft || (!!active && isChat(active));
  const tabs = chatOpen ? TABS.filter((x) => x.id === 'agent') : TABS;
  const body =
    !ws && !sessionTab ? null : ws && tab === 'review' ? (
      <div className="grid gap-5">
        <AttentionPanel />
        <ReviewView ws={ws} />
      </div>
    ) : ws && tab === 'run' ? (
      <RunView ws={ws} sessions={sessions} />
    ) : ws && tab === 'files' ? (
      <FilesView ws={ws} initialPath={params.get('file')} />
    ) : draft ? (
      <ChatDraft
        key={sessionParam ?? 'new'}
        projectId={draft.projectId}
        focus={focus}
        onStarted={openChat}
      />
    ) : active ? (
      isConversationKind(active.kind) ? (
        <ConversationView
          key={active.id}
          s={active}
          returnTo={returnTo(active.id) ?? (active.bench ? benchPath(active.bench) : null)}
          variant={focus ? 'focus' : 'classic'}
        />
      ) : (
        <div className={cn('flex min-h-0 flex-1 flex-col', focus && 'p-2 md:p-4')}>
          {active.kind === 'web' ? (
            <WebRunLog key={active.id} s={active} returnTo={returnTo(active.id)} />
          ) : (
            <AgentView
              key={active.id}
              s={active}
              returnTo={returnTo(active.id) ?? (active.bench ? benchPath(active.bench) : null)}
            />
          )}
        </div>
      )
    ) : sessionsQ.isPending ? (
      <SessionsLoading variant="pane" />
    ) : sessionsQ.error && !sessionsQ.data ? (
      <SessionsLoadError error={sessionsQ.error} onRetry={() => void sessionsQ.refetch()} />
    ) : (
      <div className="grid flex-1 place-items-center p-8 text-center text-sm text-muted-foreground">
        <div className="grid justify-items-center gap-3">
          <p>{tab === 'agent' ? t('cockpit.sheet.noAgent') : t('cockpit.sheet.noTerminal')}</p>
          <Button onClick={() => setPicker(true)}>
            <Plus className="size-4" aria-hidden />{' '}
            {tab === 'agent' ? t('cockpit.sheet.startAgent') : t('cockpit.sheet.openTerminal')}
          </Button>
        </div>
      </div>
    );

  const paneKey = `${tab}:${sessionTab ? (active?.id ?? (draft ? sessionParam : '')) : (wsId ?? '')}`;
  const workspaceMenu = (
    <WorkspaceMenu
      workspaces={workspaces}
      current={ws}
      waitingIn={waitingCount}
      liveIn={liveIn}
      cardTitleIn={cardTitleIn}
      onPick={(id) => set({ ws: id, session: null })}
      onRemove={removeWorktree}
      removing={removeWs.isPending}
    />
  );
  const dialogs = (
    <>
      {ws && (
        <StartCardDialog
          ws={ws}
          workspaces={workspaces}
          cardId={startCardId}
          open={startCard || startCardId !== null}
          onClose={() => {
            setStartCard(false);
            if (startCardId !== null) set({ startCard: null });
          }}
          onStarted={(id, workspaceId) =>
            set({ ws: workspaceId, tab: 'agent', session: id, startCard: null })
          }
        />
      )}
      <NewSession
        open={picker}
        onClose={() => setPicker(false)}
        workspaces={workspaces}
        initialWs={wsId}
        onStarted={(id, w, kind) =>
          set({ ws: w, session: id, tab: kind === 'shell' ? 'terminal' : 'agent' })
        }
      />
      {confirmDialog}
    </>
  );

  if (focus) {
    return (
      <>
        <FocusFrame
          frameRef={fit.ref}
          height={fit.height}
          workspaceMenu={workspaceMenu}
          title={
            sessionTab && active ? (
              <>
                <SessionName
                  className="min-w-0 text-sm font-semibold tracking-tight"
                  title={sessionLabel(active, sessions, t)}
                  naming={isNaming(active)}
                />
                <span className="max-sm:hidden">
                  {isConversationKind(active.kind) && shownPartState(active) !== 'active' ? (
                    <PartStatus s={active} sessions={allSessions} />
                  ) : (
                    <Helper session={active} />
                  )}
                </span>
                <PartSwitch s={active} sessions={allSessions} onPick={pickSession} />
              </>
            ) : null
          }
          tabs={tabs.map((x) => ({ id: x.id, icon: x.icon, label: t(`cockpit.tabs.${x.id}`) }))}
          tab={tab}
          onTab={(id) => set({ tab: id })}
          rail={{
            sessions: allSessions,
            workspaces,
            active: active?.id ?? sessionParam,
            onPick: pickSession,
            onNew: () => setPicker(true),
            onStartCard: () => setStartCard(true),
            onOpenChat: openChat,
          }}
          needsYou={sessions.filter((x) => helperState(x) === 'needs-you').length}
          scroll={sessionTab && !!active}
        >
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={paneKey}
              initial={reduced ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={reduced ? { duration: 0 } : SPRING.settle}
              className="flex min-h-0 flex-1 flex-col"
            >
              {body}
            </motion.div>
          </AnimatePresence>
        </FocusFrame>
        {dialogs}
      </>
    );
  }

  return (
    // Fills the room it is given; the CSS height is the first frame's guess (see useFitHeight).
    <div
      ref={fit.ref}
      style={fit.height ? { height: fit.height } : undefined}
      className="mx-auto flex h-[calc(100dvh-9rem)] w-full max-w-6xl min-w-0 flex-col gap-2 max-md:-mt-3 md:h-[calc(100dvh-7.5rem)] md:gap-3"
    >
      <section className="ck-sheet flex min-h-0 flex-1 flex-col overflow-hidden rounded-sheet">
        <header className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-hairline px-3 py-2 md:gap-y-2 md:px-5 md:py-2.5">
          <h1 className="sr-only">{t('cockpit.title')}</h1>
          {workspaceMenu}
          {sessionTab && active && (
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <SessionName
                className="min-w-0 text-sm font-semibold tracking-tight md:text-base"
                title={sessionLabel(active, sessions, t)}
                naming={isNaming(active)}
              />
              {/* On a phone the layout switch takes this room; the dock still shows the helper. */}
              <span className="max-sm:hidden">
                <Helper session={active} />
              </span>
            </span>
          )}
          {/* A chat has only the Agent view: a switch with one option is noise, so it shows from two up. */}
          {tabs.length > 1 && (
            <nav
              aria-label={t('cockpit.tabs.label')}
              className="-mx-1 flex max-w-full shrink-0 gap-0.5 overflow-x-auto rounded-surface bg-muted p-0.5 [scrollbar-width:none] max-md:order-last max-md:w-full sm:ml-auto"
            >
              {tabs.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  onClick={() => set({ tab: x.id })}
                  aria-current={tab === x.id ? 'page' : undefined}
                  className={cn(
                    'flex h-7 flex-1 shrink-0 items-center justify-center gap-1.5 rounded-control px-2.5 text-xs sm:px-3 whitespace-nowrap focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:h-8 md:flex-none',
                    tab === x.id
                      ? 'bg-card font-semibold text-foreground shadow-rest'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <x.icon className="size-3.5 max-sm:hidden" aria-hidden />{' '}
                  {t(`cockpit.tabs.${x.id}`)}
                </button>
              ))}
            </nav>
          )}
          {/* The way back to Focus, mirroring the Focus header's switch to Classic. */}
          <button
            type="button"
            onClick={() => setLayout('focus')}
            aria-label={t('cockpit.focus.toFocus')}
            title={t('cockpit.focus.toFocus')}
            className={cn(
              'grid size-8 shrink-0 place-items-center rounded-control text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              // Without the tab switch it keeps the right edge on its own.
              tabs.length < 2 && 'ml-auto',
            )}
          >
            <PanelLeft className="size-4" aria-hidden />
          </button>
        </header>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={paneKey}
            initial={reduced ? false : { opacity: 0.35, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
            className={cn(
              'flex min-h-0 flex-1 flex-col gap-2 px-2.5 py-2 md:px-6 md:py-4',
              !(sessionTab && active) && 'overflow-y-auto',
            )}
          >
            {body}
          </motion.div>
        </AnimatePresence>
      </section>
      <SessionDock
        sessions={allSessions}
        workspaces={workspaces}
        active={active?.id ?? sessionParam}
        onPick={pickSession}
        onNew={() => setPicker(true)}
        onStartCard={() => setStartCard(true)}
        onChats={() => setChatsOpen(true)}
        compact={sessionTab && !!active}
      />
      <Dialog open={chatsOpen} onOpenChange={setChatsOpen}>
        <DialogContent variant="sheet" className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('cockpit.chats.open')}</DialogTitle>
          </DialogHeader>
          <div className="max-h-[60dvh] overflow-y-auto">
            <FilteredChatList
              queryKey="cockpit"
              sessions={sessions}
              workspaces={workspaces}
              active={active?.id ?? sessionParam}
              onOpen={(s) => {
                setChatsOpen(false);
                openChat(s);
              }}
              toolbarClassName="sticky top-0 z-10 bg-popover px-1 pb-2"
            />
          </div>
          <BulkBar sessions={sessions} className="-mx-1 rounded-control" />
        </DialogContent>
      </Dialog>

      {dialogs}
    </div>
  );
}

/**
 * "Back to test device" for a session sent from the Test Bench: taken from `?returnTo=` and remembered per session in
 * this browser, so it survives a reload or opening the cockpit from the notification. Only in-app bench paths.
 */
function useSessionReturnTo(
  sessionId: string | null,
  fromUrl: string | null,
): (id: string) => string | null {
  const [map, setMap] = useState<Record<string, string>>(readBenchReturns);
  useEffect(() => {
    if (!sessionId || !isBenchPath(fromUrl) || map[sessionId] === fromUrl) return;
    setMap(rememberBenchReturn(sessionId, fromUrl, map));
  }, [sessionId, fromUrl, map]);
  return (id: string) =>
    isBenchPath(map[id] ?? null)
      ? map[id]!
      : id === sessionId && isBenchPath(fromUrl)
        ? fromUrl
        : null;
}
