import { MrSessionLink } from '@/components/mr/MrSessionLink';
import { RunBranchButton } from '@/components/runBranch/RunBranchButton';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ExternalLink, FilePen, ScanSearch, Wand2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import type { MrDetail as MrDetailData } from '@relay/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { ActionBadge, SourceNote, useUserLabel } from '@/components/MrBits';
import { ChangesTab } from '@/components/mr/detail/ChangesTab';
import { MrChecks } from '@/components/mr/detail/MrChecks';
import { MrTabs, mrPanelId, mrTabId, type MrTab } from '@/components/mr/detail/MrTabs';
import { OverviewTab } from '@/components/mr/detail/OverviewTab';
import { ActivityFeed, type FeedFilter } from '@/components/mr/history/ActivityFeed';
import { CommitsPanel } from '@/components/mr/history/CommitsPanel';
import { Segmented } from '@/components/mr/history/Segmented';
import { UnresolvedNav } from '@/components/mr/history/UnresolvedNav';
import { LoadBar, LoadingBlock, SkeletonRows } from '@/components/loading';
import { describeError } from '@/lib/api';
import { useMrDetail, useMrHistory } from '@/lib/mrApi';
import { MrReviseDialog } from '@/components/mr/MrReviseDialog';
import { MrProposeDialog } from '@/components/mr/MrProposeDialog';
import { FixThreadsDialog } from '@/components/mr/FixThreadsDialog';
import { NewComment, type ThreadContext } from '@/components/mr/Thread';
import { reviewLink } from '@/lib/reviewApi';
import { safeHref } from '@/lib/utils';
import { SPRING } from '@/lib/motion/presets';
import { useReducedMotion, useWide } from '@/workspace/useMedia';
import { ViewerSourceContext } from '@/review/viewer/source';
import { DetailSkeleton } from '@/mrDetail/DetailSkeleton';
import { useInboxPeek } from '@/mrDetail/peek';
import type { ViewerSource } from '@/review/viewer/store';

type Tab = 'overview' | 'commits' | 'changes' | 'activity' | 'checks';

const OPEN_THREAD = '[data-thread-id][data-thread-open]';

const iconBtn =
  'inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

/** One tab's content, wired to its tab for screen readers. */
function Panel({ id, children }: { id: Tab; children: React.ReactNode }) {
  return (
    <div role="tabpanel" id={mrPanelId(id)} aria-labelledby={mrTabId(id)} className="min-w-0">
      {children}
    </div>
  );
}

function Body({
  d,
  tab,
  setTab,
  feed,
  setFeed,
  scroller,
}: {
  d: MrDetailData;
  tab: Tab;
  setTab: (t: Tab) => void;
  feed: FeedFilter;
  setFeed: (f: FeedFilter) => void;
  scroller: React.RefObject<HTMLDivElement | null>;
}) {
  const { t } = useTranslation();
  const { mr } = d;
  const repo = mr.repoId;
  const iid = mr.iid;
  const ctx = useMemo<ThreadContext>(() => {
    // Avatars come with notes; people who only review (no comment yet) get initials.
    const avatars = new Map<string, string>();
    for (const x of d.discussions.threads)
      for (const n of x.notes) if (n.author && n.avatar) avatars.set(n.author, n.avatar);
    return {
      repo,
      iid,
      mrAuthor: mr.author,
      refs: d.refs,
      people: (d.people ?? []).map((p) => ({ ...p, avatar: avatars.get(p.username) ?? null })),
    };
  }, [repo, iid, mr.author, d.refs, d.people, d.discussions.threads]);
  const history = useMrHistory(repo, iid);
  const viewerSource = useMemo<ViewerSource>(() => ({ kind: 'mr', repo, iid }), [repo, iid]);
  const [commit, setCommit] = useState<string | null>(null);
  const openCommit = useCallback(
    (sha: string) => {
      setCommit(sha);
      setTab('commits');
    },
    [setTab],
  );
  const activity = d.activity ?? [];
  const openThreads = useMemo(
    () => d.discussions.threads.filter((x) => x.resolvable && !x.resolved),
    [d.discussions.threads],
  );
  const unresolved = openThreads.length;
  const [fixing, setFixing] = useState(false);
  /** The threads "Fix all N threads now" picked; null = every open thread. */
  const [fixPicked, setFixPicked] = useState<readonly string[] | null>(null);
  const fixAll = useCallback(() => {
    setFixPicked(null);
    setFixing(true);
  }, []);
  const fixThese = useCallback((ids: readonly string[]) => {
    setFixPicked(ids);
    setFixing(true);
  }, []);
  const goToThread = useCallback(() => {
    setTab('overview');
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(OPEN_THREAD)?.scrollIntoView({ block: 'start' }),
    );
  }, [setTab]);

  // A new tab starts at its top.
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [tab, scroller]);

  return (
    <ViewerSourceContext.Provider value={viewerSource}>
      <div ref={scroller} className="min-w-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="grid min-w-0 gap-4 p-4 sm:p-6">
          {d.liveErrors.length > 0 && (
            <Alert>
              <AlertTitle>{t('mrDetail.notLive')}</AlertTitle>
              <AlertDescription>
                <ul className="list-disc pl-4">
                  {d.liveErrors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          )}

          {tab === 'overview' && (
            <Panel id="overview">
              <OverviewTab
                d={d}
                ctx={ctx}
                history={history.data}
                onOpenCommit={openCommit}
                onAllActivity={() => setTab('activity')}
                onFixAll={fixAll}
                onFixThese={fixThese}
              />
            </Panel>
          )}

          {tab === 'commits' && (
            <Panel id="commits">
              {history.isPending && (
                <LoadingBlock label={t('mrDetail.commits.loading')} skeleton={<SkeletonRows />} />
              )}
              {history.error && (
                <p className="text-sm text-muted-foreground">
                  {t('mrDetail.commits.error')}: {describeError(history.error)}
                </p>
              )}
              {history.data && (
                <CommitsPanel
                  repo={repo}
                  iid={iid}
                  history={history.data}
                  selected={commit}
                  onSelect={setCommit}
                />
              )}
            </Panel>
          )}

          {tab === 'changes' && (
            <Panel id="changes">
              <ChangesTab repo={repo} iid={iid} />
            </Panel>
          )}

          {tab === 'activity' && (
            <Panel id="activity">
              <div className="grid min-w-0 gap-4">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <SourceNote source={d.discussions.source} />
                  <Segmented
                    label={t('mrDetail.activity.filterLabel')}
                    value={feed}
                    onChange={setFeed}
                    options={[
                      { value: 'all', label: t('mrDetail.activity.all') },
                      { value: 'comments', label: t('mrDetail.activity.comments') },
                      { value: 'history', label: t('mrDetail.activity.history') },
                    ]}
                  />
                </div>
                <ActivityFeed
                  threads={d.discussions.threads}
                  activity={activity}
                  ctx={ctx}
                  history={history.data}
                  filter={feed}
                  onOpenCommit={openCommit}
                />
                <NewComment ctx={ctx} />
                <p className="text-xs text-muted-foreground">{t('mrDetail.activity.footnote')}</p>
              </div>
            </Panel>
          )}

          {tab === 'checks' && (
            <Panel id="checks">
              <MrChecks d={d} unresolved={unresolved} onGoToThread={goToThread} onFixAll={fixAll} />
            </Panel>
          )}
        </div>
      </div>

      {/* The merge decision stays in view beside whatever tab is open (desktop). */}
      <aside className="hidden w-80 shrink-0 overflow-y-auto overscroll-contain border-l border-hairline bg-muted/25 p-5 lg:block">
        <MrChecks d={d} unresolved={unresolved} onGoToThread={goToThread} onFixAll={fixAll} />
      </aside>
      <FixThreadsDialog
        repo={repo}
        iid={iid}
        branch={mr.sourceBranch}
        threads={openThreads}
        people={ctx.people}
        preselected={fixPicked}
        open={fixing}
        onClose={() => setFixing(false)}
      />
    </ViewerSourceContext.Provider>
  );
}

/** MR Detail drawer. A nested route of the MR Inbox, so deep links and Back work. */
export function MrDetail() {
  const { t } = useTranslation();
  const userLabel = useUserLabel();
  const { repo = '', iid = '' } = useParams();
  const navigate = useNavigate();
  const { search } = useLocation();
  const n = Number(iid);
  const valid = Number.isInteger(n) && n > 0 ? n : 0;
  const q = useMrDetail(repo, valid);
  const history = useMrHistory(repo, valid);
  const peek = useInboxPeek(repo, valid);
  // Closing first slides the drawer out, then leaves the route: unmounting the route at once would cut the exit.
  const [open, setOpen] = useState(true);
  const reduced = useReducedMotion();
  const wide = useWide();
  const close = () => navigate({ pathname: '/mrs', search });
  const webHref = safeHref(q.data?.mr.webUrl);
  // Only a draft MR takes more agent work: a ready one is with its reviewers.
  const canRevise = q.data?.mr.state === 'opened' && q.data.mr.draft;
  const [revising, setRevising] = useState(false);
  // Any open MR: an agent commits a change on its branch (Code Review's Propose changes); the user pushes.
  const canPropose = q.data?.mr.state === 'opened';
  const [proposing, setProposing] = useState(false);
  const [rawTab, setTab] = useState<Tab>('overview');
  // Checks live in the side rail on desktop: their tab exists only below `lg`.
  const tab: Tab = wide && rawTab === 'checks' ? 'overview' : rawTab;
  const [feed, setFeed] = useState<FeedFilter>('all');
  const scroller = useRef<HTMLDivElement>(null);
  const slide = reduced ? { opacity: 0 } : { opacity: 0, x: 48 };

  // The navigator jumps to open threads: the overview and the full feed both show them.
  const revealThreads = useCallback(() => {
    setTab((x) => (x === 'overview' || x === 'activity' ? x : 'activity'));
    setFeed((f) => (f === 'history' ? 'all' : f));
  }, []);

  const d = q.data;
  const tabs: MrTab<Tab>[] = [
    { id: 'overview', label: t('mrDetail.tabs.overview') },
    {
      id: 'commits',
      label: t('mrDetail.tabs.commits'),
      count: history.data
        ? `${history.data.commits.length}${history.data.truncated ? '+' : ''}`
        : undefined,
    },
    {
      id: 'changes',
      label: t('mrDetail.tabs.changes'),
      count:
        d?.files.source === 'live'
          ? `${d.files.files.length}${d.files.truncated ? '+' : ''}`
          : undefined,
    },
    {
      id: 'activity',
      label: t('mrDetail.tabs.activity'),
      count: d ? d.discussions.threads.length + (d.activity?.length ?? 0) : undefined,
    },
    { id: 'checks', label: t('mrDetail.tabs.checks'), narrowOnly: true },
  ];

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <AnimatePresence onExitComplete={close}>
        {open && (
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Overlay forceMount asChild>
              <motion.div
                className="fixed inset-0 z-50 bg-scrim/50"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={reduced ? { duration: 0.15 } : SPRING.settle}
              />
            </DialogPrimitive.Overlay>
            <DialogPrimitive.Content
              forceMount
              asChild
              aria-describedby={undefined}
              data-reward-through
              // Esc in a box with an open suggestion list (`!`, `@`) closes the list, not the drawer: Radix hears the
              // key first, before the box can stop it.
              onEscapeKeyDown={(e) => {
                if (document.querySelector('[data-floating-menu]')) e.preventDefault();
              }}
              // A reward's Continue button is outside this drawer, but pressing it must not close the drawer.
              onInteractOutside={(e) => {
                const target = e.detail.originalEvent.target;
                if (target instanceof Element && target.closest('[data-reward-layer]')) {
                  e.preventDefault();
                }
              }}
            >
              <motion.div
                className="fixed inset-0 z-50 flex w-full min-w-0 flex-col overflow-hidden bg-background shadow-float outline-none will-change-transform sm:left-auto sm:max-w-2xl sm:border-l lg:max-w-5xl"
                initial={slide}
                animate={{ opacity: 1, x: 0 }}
                exit={slide}
                transition={reduced ? { duration: 0.15 } : SPRING.settle}
              >
                {/* Who and what, the one status that matters, then the tabs. It never scrolls away. */}
                <header className="relative grid min-w-0 shrink-0 gap-2 border-b border-hairline px-4 pt-3 sm:px-6">
                  <LoadBar loading={q.isPending} />
                  <div className="ld-rise flex min-w-0 items-start gap-1">
                    <div className="grid min-w-0 flex-1 gap-1 pt-1">
                      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                        <span className="truncate">
                          {d?.mr.repoName ?? peek?.repoName ?? repo} · !{iid}
                        </span>
                        {d && (
                          <span className="hidden min-w-0 truncate sm:inline">
                            <Trans
                              i18nKey="mrDetail.header.into"
                              values={{ source: d.mr.sourceBranch, target: d.mr.targetBranch }}
                              components={[
                                <code
                                  key="s"
                                  className="rounded-control bg-muted px-1 font-mono text-2xs text-foreground"
                                />,
                                <code
                                  key="t"
                                  className="rounded-control bg-muted px-1 font-mono text-2xs text-foreground"
                                />,
                              ]}
                            />
                          </span>
                        )}
                      </span>
                      <DialogPrimitive.Title
                        className="line-clamp-2 text-base leading-snug font-semibold [overflow-wrap:anywhere] sm:text-lg"
                        title={d?.mr.title ?? peek?.title}
                      >
                        {d?.mr.title ?? peek?.title ?? `${repo} !${iid}`}
                      </DialogPrimitive.Title>
                    </div>
                    {canRevise && (
                      <button
                        type="button"
                        onClick={() => setRevising(true)}
                        aria-label={t('mrDetail.header.makeChangesAria')}
                        title={t('mrDetail.header.makeChangesTitle')}
                        className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-hairline px-3 text-sm font-medium transition-[background-color,transform] duration-150 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none active:scale-[0.97]"
                      >
                        <Wand2 className="size-4" aria-hidden />
                        <span className="hidden sm:inline">{t('mrDetail.header.makeChanges')}</span>
                      </button>
                    )}
                    {canPropose && (
                      <button
                        type="button"
                        onClick={() => setProposing(true)}
                        aria-label={t('mrDetail.header.proposeAria')}
                        title={t('mrDetail.header.proposeTitle')}
                        className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-hairline px-3 text-sm font-medium transition-[background-color,transform] duration-150 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none active:scale-[0.97]"
                      >
                        <FilePen className="size-4" aria-hidden />
                        <span className="hidden sm:inline">{t('mrDetail.header.propose')}</span>
                      </button>
                    )}
                    <MrSessionLink repo={repo} iid={n} />
                    {d && <RunBranchButton repo={d.mr.repoId} branch={d.mr.sourceBranch} />}
                    <Link
                      {...reviewLink(repo, n, `/mrs/${repo}/${iid}${search}`, 'MR detail')}
                      aria-label={t('mrDetail.header.reviewTitle')}
                      title={t('mrDetail.header.reviewTitle')}
                      className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground shadow-rest transition-[background-color,transform] duration-150 hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none active:scale-[0.97]"
                    >
                      <ScanSearch className="size-4" aria-hidden />
                      <span className="hidden sm:inline">{t('mrDetail.header.review')}</span>
                    </Link>
                    {webHref && (
                      <a
                        href={webHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={t('mrDetail.header.openGitlab')}
                        title={t('mrDetail.header.openGitlab')}
                        className={iconBtn}
                      >
                        <ExternalLink className="size-5" aria-hidden />
                      </a>
                    )}
                    <DialogPrimitive.Close
                      className={iconBtn}
                      aria-label={t('mrDetail.header.close')}
                    >
                      <X className="size-5" />
                    </DialogPrimitive.Close>
                  </div>
                  {d && (
                    <div
                      className="ld-rise flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"
                      style={{ animationDelay: '40ms' }}
                    >
                      <ActionBadge action={d.mr.action} />
                      {d.mr.timing.openFor && (
                        <span>
                          {t('mrDetail.header.openFor', { age: d.mr.timing.openFor.label })}
                        </span>
                      )}
                      {d.mr.author && (
                        <span
                          className="max-w-40 truncate"
                          title={t('mrDetail.header.authorTitle', { name: d.mr.author })}
                        >
                          {t('mrDetail.header.by', { name: userLabel(d.mr.author) })}
                        </span>
                      )}
                    </div>
                  )}
                  <div className="ld-rise" style={{ animationDelay: '80ms' }}>
                    <MrTabs
                      tabs={tabs}
                      active={tab}
                      onSelect={setTab}
                      label={t('mrDetail.tabs.label')}
                      trailing={
                        d && (
                          <UnresolvedNav threads={d.discussions.threads} onReveal={revealThreads} />
                        )
                      }
                    />
                  </div>
                </header>
                {canRevise && d && (
                  <MrReviseDialog
                    repo={repo}
                    iid={n}
                    branch={d.mr.sourceBranch}
                    open={revising}
                    onClose={() => setRevising(false)}
                  />
                )}

                {canPropose && (
                  <MrProposeDialog
                    repo={repo}
                    iid={n}
                    open={proposing}
                    onClose={() => setProposing(false)}
                    onShowChanges={() => setTab('changes')}
                  />
                )}

                {/* The skeleton gives way to the MR with a short cross-fade, not a hard cut. */}
                <div key={d ? 'mr' : 'wait'} className="ld-fade flex min-h-0 min-w-0 flex-1">
                  {q.isPending && <DetailSkeleton />}
                  {q.error && (
                    <div className="p-6">
                      <Alert variant="destructive">
                        <AlertTitle>{t('mrDetail.loadError')}</AlertTitle>
                        <AlertDescription>{describeError(q.error)}</AlertDescription>
                      </Alert>
                    </div>
                  )}
                  {d && (
                    <Body
                      d={d}
                      tab={tab}
                      setTab={setTab}
                      feed={feed}
                      setFeed={setFeed}
                      scroller={scroller}
                    />
                  )}
                </div>
              </motion.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </DialogPrimitive.Root>
  );
}
