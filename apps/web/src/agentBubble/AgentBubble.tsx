import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { motion } from 'motion/react';
import { ArrowLeft, Bot, ExternalLink, Plus, X } from 'lucide-react';
import { Spinner } from '@/components/loading';
import { ListToolbar } from '@/cockpit/ListToolbar';
import { sessionLabel } from '@/cockpit/SessionDock';
import { useListFilter } from '@/cockpit/useListFilter';
import { describeError } from '@/lib/api';
import { useBuilds } from '@/lib/buildApi';
import { CHAT_START_MODE, useStartChat } from '@/lib/chatApi';
import { useWorkspaces } from '@/lib/cockpitApi';
import { useEnabledNav } from '@/lib/features';
import { bindingNow, formatCombo, matchesCombo, useBinding } from '@/lib/keybindings';
import { sessionHref } from '@/lib/mrSessions';
import { useSessions, type SessionView } from '@/lib/sessionApi';
import { useRepos } from '@/lib/settingsApi';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';
import { BubbleBuildChat, BubbleSessionChat } from './BubbleChats';
import { useBubbleStore, type BubbleTab } from './bubbleStore';
import { ChatsTab } from './ChatsTab';
import { RunList } from './RunList';
import { attentionCount, filterRunItems, runItems, type RunItem } from './runItems';
import { StopBar } from './StopBar';

const PHONE = '(max-width: 639px)';

function useIsPhone(): boolean {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE);
    const on = () => setPhone(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return phone;
}

/**
 * The agent bubble at the bottom right of every page but the Cockpit, while the Cockpit is set up and the bubble is
 * switched on (Settings → This browser). Its panel has two tabs, Running (what runs, with Stop) and Chats (every chat
 * and the stopped agents), and opens one agent's chat, or a failed build's diagnosis chat, without leaving the page.
 */
export function AgentBubble() {
  const cockpitOn = useEnabledNav().some((n) => n.to === '/cockpit');
  const onCockpit = useLocation().pathname.startsWith('/cockpit');
  const enabled = useBubbleStore((s) => s.enabled);
  if (!cockpitOn || !enabled || onCockpit) return null;
  return <Bubble />;
}

function Bubble() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const reduced = useReducedMotion();
  const phone = useIsPhone();
  const open = useBubbleStore((s) => s.open);
  const view = useBubbleStore((s) => s.view);
  const picked = useBubbleStore((s) => s.picked);
  const setOpen = useBubbleStore((s) => s.setOpen);
  const toggle = useBubbleStore((s) => s.toggle);
  const show = useBubbleStore((s) => s.show);
  const tab = useBubbleStore((s) => s.tab);
  const setTab = useBubbleStore((s) => s.setTab);
  const combo = formatCombo(useBinding('toggleAgentBubble'));

  const sessionsQ = useSessions();
  const buildsQ = useBuilds();
  const workspaces = useWorkspaces().data ?? [];
  const repos = useRepos().data ?? [];
  const sessions = useMemo(() => sessionsQ.data ?? [], [sessionsQ.data]);
  const builds = useMemo(() => buildsQ.data?.items ?? [], [buildsQ.data]);
  const items = useMemo(() => runItems(sessions, builds, Date.now()), [sessions, builds]);
  const pickedItems = items.filter((it) => picked.includes(it.key));
  const count = attentionCount(sessions);
  const repoName = (id: string) => repos.find((r) => r.id === id)?.name ?? id;
  // The Running tab's toolbar: the running sessions go through the Cockpit's filters, builds through the search.
  const running = useMemo(
    () => items.flatMap((it) => ('session' in it ? [it.session] : [])),
    [items],
  );
  const runFilter = useListFilter('bubbleRunning', running, workspaces);
  const runLabel = (it: RunItem) =>
    'session' in it
      ? sessionLabel(it.session, sessions, t)
      : t('agentBubble.build.title', { repo: repoName(it.build.job.repoId) });
  const shown = filterRunItems(items, runFilter.q, (it) => ({
    label: runLabel(it),
    placeName: 'session' in it ? runFilter.placeName(it.session) : null,
    hits: runFilter.hits,
  }));

  // The badge pops when more agents wait for you; the panel never opens by itself.
  const last = useRef(count);
  const [pulse, setPulse] = useState(0);
  useEffect(() => {
    if (count > last.current) setPulse((p) => p + 1);
    last.current = count;
  }, [count]);

  // ⌥A / Alt+A (rebindable) opens and closes it, also while typing; never behind a dialog or in a terminal.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat) return;
      if (!matchesCombo(e, bindingNow('toggleAgentBubble'))) return;
      if (e.target instanceof Element && e.target.closest('.xterm')) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      e.preventDefault();
      useBubbleStore.getState().toggle();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // The model and account alerts share this corner: they rise above the bubble, and step left of an open panel.
  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty('--agent-bubble-bottom', '4.25rem');
    if (open && !phone)
      root.setProperty('--agent-bubble-right', 'calc(min(26rem, 100vw - 2rem) + 1rem)');
    else root.removeProperty('--agent-bubble-right');
    return () => {
      root.removeProperty('--agent-bubble-bottom');
      root.removeProperty('--agent-bubble-right');
    };
  }, [open, phone]);

  const startChat = useStartChat();
  const newChat = (projectId?: string | null) =>
    startChat.mutate(
      { mode: CHAT_START_MODE, ...(projectId ? { projectId } : {}) },
      { onSuccess: (s) => show({ type: 'session', id: s.id }) },
    );
  const openInCockpit = (s: SessionView) => {
    setOpen(false);
    void navigate(sessionHref(s));
  };

  const onOpen = (it: RunItem) => {
    switch (it.kind) {
      case 'agent':
        show({ type: 'session', id: it.session.id });
        return;
      case 'terminal':
        setOpen(false);
        void navigate(sessionHref(it.session));
        return;
      case 'build':
        void navigate('/builds');
        return;
      case 'buildChat':
        show({ type: 'build', jobId: it.build.job.id });
        return;
    }
  };

  const openSession =
    view.type === 'session' ? (sessions.find((s) => s.id === view.id) ?? null) : null;
  const openBuild =
    view.type === 'build' ? (builds.find((b) => b.job.id === view.jobId) ?? null) : null;

  const title =
    view.type === 'session'
      ? openSession
        ? sessionLabel(openSession, sessions, t)
        : t('agentBubble.chat')
      : view.type === 'build'
        ? openBuild
          ? t('agentBubble.build.title', { repo: repoName(openBuild.job.repoId) })
          : t('agentBubble.chat')
        : t('agentBubble.title');

  return (
    <>
      {open && (
        <section
          aria-label={t('agentBubble.title')}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]'))
              return;
            setOpen(false);
          }}
          className={cn(
            // The panel holds a lot of text: nearly solid glass, so the page behind does not get in the way.
            'glass glass-panel fixed z-50 flex flex-col overflow-hidden border border-hairline bg-popover shadow-lift',
            'right-4 bottom-[calc(max(1rem,env(safe-area-inset-bottom))+3.75rem)] h-[min(40rem,calc(100dvh-6.5rem))] w-[min(26rem,calc(100vw-2rem))] rounded-sheet',
            'max-sm:inset-0 max-sm:h-dvh max-sm:w-full max-sm:rounded-none',
          )}
        >
          <header className="flex items-center gap-1 border-b border-hairline px-2 py-1.5">
            {view.type !== 'list' && (
              <HeaderButton
                label={t('agentBubble.back')}
                onClick={() => show({ type: 'list' })}
                icon={ArrowLeft}
              />
            )}
            <h2 className="min-w-0 flex-1 truncate px-1 text-sm font-semibold">{title}</h2>
            {view.type === 'list' && (
              <>
                <HeaderButton
                  label={t('agentBubble.newChat')}
                  onClick={() => newChat()}
                  icon={Plus}
                  busy={startChat.isPending}
                />
                <HeaderButton
                  label={t('agentBubble.openCockpit')}
                  onClick={() => {
                    setOpen(false);
                    void navigate('/cockpit');
                  }}
                  icon={Bot}
                />
              </>
            )}
            {view.type === 'session' && openSession && (
              <HeaderButton
                label={t('agentBubble.openInCockpit')}
                onClick={() => {
                  setOpen(false);
                  void navigate(sessionHref(openSession));
                }}
                icon={ExternalLink}
              />
            )}
            {view.type === 'build' && (
              <HeaderButton
                label={t('agentBubble.openInBuilds')}
                onClick={() => void navigate('/builds')}
                icon={ExternalLink}
              />
            )}
            <HeaderButton label={t('agentBubble.close')} onClick={() => setOpen(false)} icon={X} />
          </header>

          {view.type === 'list' && (
            <>
              <BubbleTabs tab={tab} onTab={setTab} needsYou={count} />
              {startChat.error && (
                <p className="px-4 pt-2 text-xs text-destructive">
                  {describeError(startChat.error)}
                </p>
              )}
              {tab === 'running' ? (
                <>
                  <ListToolbar
                    queryKey="bubbleRunning"
                    places={runFilter.places}
                    kinds={runFilter.kinds}
                    ship={false}
                    grouping={false}
                    search={runFilter.search}
                    className="shrink-0 px-2 pt-2"
                  />
                  <div className="min-h-0 flex-1 overflow-y-auto p-2">
                    {sessionsQ.isPending ? (
                      <div className="grid place-items-center p-6">
                        <Spinner className="size-4" aria-hidden />
                      </div>
                    ) : sessionsQ.isError ? (
                      <p className="p-6 text-center text-sm text-destructive">
                        {t('agentBubble.loadError')}
                      </p>
                    ) : items.length === 0 ? (
                      <div className="grid gap-1 p-6 text-center">
                        <p className="text-sm text-foreground">{t('agentBubble.empty')}</p>
                        <p className="text-xs text-muted-foreground">
                          {t('agentBubble.emptyHint')}
                        </p>
                      </div>
                    ) : shown.length === 0 ? (
                      <p className="p-6 text-center text-sm text-muted-foreground">
                        {t('cockpit.listQuery.noSessionMatch')}
                      </p>
                    ) : (
                      <RunList
                        items={shown}
                        sessions={sessions}
                        workspaces={workspaces}
                        repoName={repoName}
                        onOpen={onOpen}
                        onOpenInCockpit={openInCockpit}
                        onOpenBuilds={() => void navigate('/builds')}
                      />
                    )}
                  </div>
                  <StopBar picked={pickedItems} />
                </>
              ) : (
                <ChatsTab
                  sessions={sessions}
                  workspaces={workspaces}
                  active={null}
                  onOpenSession={(id) => show({ type: 'session', id })}
                  onStartChat={newChat}
                  onOpenInCockpit={openInCockpit}
                />
              )}
            </>
          )}
          {view.type === 'session' && (
            <div className="flex min-h-0 flex-1 flex-col">
              <BubbleSessionChat s={openSession} />
            </div>
          )}
          {view.type === 'build' && <BubbleBuildChat build={openBuild} />}
        </section>
      )}

      {!(open && phone) && (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-label={
            count > 0 ? t('agentBubble.toggleNeedsYou', { count }) : t('agentBubble.toggle')
          }
          title={`${count > 0 ? t('agentBubble.toggleNeedsYou', { count }) : t('agentBubble.toggle')} · ${combo}`}
          className={cn(
            'glass fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 grid size-12 place-items-center rounded-full border border-hairline shadow-lift',
            'text-foreground transition-colors hover:text-primary-ink focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            open && 'text-primary-ink',
          )}
        >
          {open ? <X className="size-5" aria-hidden /> : <Bot className="size-5" aria-hidden />}
          {count > 0 && (
            <motion.span
              key={pulse}
              aria-hidden
              initial={reduced || pulse === 0 ? false : { scale: 1.6 }}
              animate={{ scale: 1 }}
              transition={{ type: 'spring', stiffness: 500, damping: 18 }}
              className="absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-emphasis px-1 text-2xs font-semibold text-background tabular-nums"
            >
              {count}
            </motion.span>
          )}
        </button>
      )}
    </>
  );
}

/** Running (what runs now, with Stop) and Chats (every chat and the stopped agents). */
function BubbleTabs({
  tab,
  onTab,
  needsYou,
}: {
  tab: BubbleTab;
  onTab: (tab: BubbleTab) => void;
  needsYou: number;
}) {
  const { t } = useTranslation();
  const tabs: BubbleTab[] = ['running', 'chats'];
  return (
    <div
      role="tablist"
      aria-label={t('agentBubble.tabs.label')}
      className="mx-2 mt-2 flex shrink-0 gap-0.5 rounded-surface bg-muted p-0.5"
    >
      {tabs.map((id) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={tab === id}
          onClick={() => onTab(id)}
          className={cn(
            'flex h-7 flex-1 items-center justify-center gap-1.5 rounded-control text-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            tab === id
              ? 'bg-card font-semibold text-foreground shadow-rest'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {t(`agentBubble.tabs.${id}`)}
          {id === 'running' && needsYou > 0 && (
            <span className="grid h-4 min-w-4 place-items-center rounded-full bg-emphasis px-1 text-micro font-semibold text-background tabular-nums">
              <span className="sr-only">{t('agentBubble.tabs.needsYou', { count: needsYou })}</span>
              <span aria-hidden>{needsYou}</span>
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

function HeaderButton({
  label,
  onClick,
  icon: Icon,
  busy = false,
}: {
  label: string;
  onClick: () => void;
  icon: typeof X;
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-label={label}
      title={label}
      className="grid size-8 shrink-0 place-items-center rounded-control text-muted-foreground hover:bg-card hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
    >
      {busy ? <Spinner className="size-4" aria-hidden /> : <Icon className="size-4" aria-hidden />}
    </button>
  );
}
