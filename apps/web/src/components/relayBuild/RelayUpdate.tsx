import { useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Minimize2, RefreshCw, RotateCw, TriangleAlert, Wand2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { create } from 'zustand';
import type { RelayBuildStatus } from '@relay/shared';
import { Spinner } from '@/components/loading';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { describeError } from '@/lib/api';
import { sessionHref } from '@/lib/mrSessions';
import {
  fetchRebuildProgress,
  fetchRelayBuild,
  relayBuildDue,
  relayBuildKey,
  relayUpdateStartable,
  restartHostAgent,
  useFixRebuild,
  useRelayBuild,
  useStartRebuild,
} from '@/lib/relayBuildApi';
import { cn } from '@/lib/utils';
import { toast, toastCopied } from '@/components/toast';

type Phase =
  | { k: 'review' }
  | { k: 'building'; id: string; pulled: boolean; built: boolean }
  | { k: 'switching' }
  | { k: 'agent' }
  /** `held`: the new dashboard answers, but the dialog was in the background, so the reload waits for the user. */
  | { k: 'done'; reload: boolean; pulled?: boolean; held?: boolean }
  /** `rebuilt`: the new dashboard already answers, only the agent step failed: reloading picks it up. */
  | { k: 'failed'; id: string | null; message: string | null; rebuilt?: boolean };

const LOG_LINES = 400;

/**
 * Opened from the sidebar pill, the command palette and the action card in a Cockpit chat. `autostart`: the card's
 * "Rebuild Relay" skips the review and starts at once.
 *
 * The update's phase and log live here, not in the dialog, so an update keeps running while the dialog is closed
 * (in the background) and the pill can show how it goes.
 */
export const useRelayUpdateStore = create<{
  open: boolean;
  autostart: boolean;
  phase: Phase;
  log: string[];
  setOpen: (v: boolean) => void;
  openAndStart: () => void;
  setPhase: (p: Phase) => void;
  appendLog: (text: string) => void;
  clearLog: () => void;
}>((set) => ({
  open: false,
  autostart: false,
  phase: { k: 'review' },
  log: [],
  setOpen: (open) => set({ open, autostart: false }),
  openAndStart: () => set({ open: true, autostart: true }),
  setPhase: (phase) => set({ phase }),
  appendLog: (text) => {
    if (!text) return;
    set((st) => ({
      log: [...st.log, ...text.replace(/\r/g, '').split('\n')].slice(-LOG_LINES),
    }));
  },
  clearLog: () => set({ log: [] }),
}));

const isBusy = (p: Phase) => p.k === 'building' || p.k === 'switching' || p.k === 'agent';

/** Each update run gets a number; a loop whose number is no longer the latest stops. Survives remounts. */
let runSeq = 0;

/** What the running Relay lacks, in a few words: the pill's detail and the chat card's. */
export function relayBehindDetail(s: RelayBuildStatus, t: TFunction): string {
  const behind = s.remote?.behind ?? 0;
  return s.job
    ? t('relayBuild.pillRunning')
    : s.needs.pull
      ? t('relayBuild.pillUpdates', { count: behind })
      : behind > 0 && s.remote?.blocked && !s.needs.dashboard && !s.needs.agent
        ? t('relayBuild.pillBlocked', { count: behind })
        : !s.needs.dashboard
          ? t('relayBuild.pillAgent')
          : s.ahead > 0
            ? t('relayBuild.pillCommits', { count: s.ahead })
            : s.source?.branch && s.source.branch !== s.built?.branch
              ? t('relayBuild.pillBranch', { branch: s.source.branch })
              : s.release && s.changedFiles.dashboard === 0
                ? t('relayBuild.pillRelease', { version: s.release })
                : t('relayBuild.pillLocal');
}

const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 8) : '?');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SWITCH_TIMEOUT_MS = 3 * 60_000;
const COMMITS_SHOWN = 8;

/**
 * The "Update Relay" pill: shown while the running Relay is behind its checkout (new commits, another branch, local
 * changes, or host agent code) or the checkout is behind its upstream on GitHub. A click opens the review: what the
 * update brings and what restarts. While an update runs in the background it shows the progress; when it ends there,
 * it offers the reload (or shows the failure).
 */
export function RelayUpdatePill({ className }: { className?: string }) {
  const { t } = useTranslation();
  const q = useRelayBuild();
  const setOpen = useRelayUpdateStore((st) => st.setOpen);
  const phase = useRelayUpdateStore((st) => st.phase);
  const s = q.data;
  const base =
    'group inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border border-hairline px-2 py-0.5 type-micro text-foreground transition-colors hover:bg-accent';

  if (isBusy(phase)) {
    const detail =
      phase.k === 'switching'
        ? t('relayBuild.pillSwitching')
        : phase.k === 'agent'
          ? t('relayBuild.pillAgentRestart')
          : phase.pulled && !phase.built
            ? t('relayBuild.pillPulling')
            : t('relayBuild.pillRunning');
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t('relayBuild.pillBusyAria')}
        title={t('relayBuild.pillBusyAria')}
        className={cn(base, className)}
      >
        <Spinner className="size-3 shrink-0" aria-hidden />
        <span className="shrink-0 font-medium">{t('relayBuild.pill')}</span>
        <span className="truncate text-muted-foreground">· {detail}</span>
      </button>
    );
  }

  if (phase.k === 'done' && phase.reload) {
    return (
      <button
        type="button"
        onClick={() => window.location.reload()}
        aria-label={t('relayBuild.pillDoneAria')}
        title={t('relayBuild.pillDoneAria')}
        className={cn(base, className)}
      >
        <Check className="size-3 shrink-0 text-success" aria-hidden />
        <span className="shrink-0 font-medium">{t('relayBuild.pillDone')}</span>
        <span className="truncate text-muted-foreground">· {t('relayBuild.reload')}</span>
      </button>
    );
  }

  if (phase.k === 'failed') {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t('relayBuild.pillFailedAria')}
        title={t('relayBuild.pillFailedAria')}
        className={cn(base, 'border-destructive/50 text-destructive', className)}
      >
        <TriangleAlert className="size-3 shrink-0" aria-hidden />
        <span className="truncate font-medium">{t('relayBuild.pillFailed')}</span>
      </button>
    );
  }

  if (!relayBuildDue(s) || !s) return null;
  const detail = relayBehindDetail(s, t);
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      aria-label={t('relayBuild.pillAria')}
      title={t('relayBuild.pillAria')}
      className={cn(base, className)}
    >
      <span aria-hidden className="relative flex size-1.5 shrink-0">
        <span className="absolute inset-0 animate-ping rounded-full bg-emphasis opacity-60 motion-reduce:hidden" />
        <span className="relative size-1.5 rounded-full bg-emphasis" />
      </span>
      <span className="shrink-0 font-medium">{t('relayBuild.pill')}</span>
      <span className="truncate text-muted-foreground">· {detail}</span>
    </button>
  );
}

/** True while the dialog is closed: the update runs in the background. */
const inBackground = () => !useRelayUpdateStore.getState().open;

export function RelayUpdateDialog() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const open = useRelayUpdateStore((st) => st.open);
  const setOpen = useRelayUpdateStore((st) => st.setOpen);
  const autostart = useRelayUpdateStore((st) => st.autostart);
  const phase = useRelayUpdateStore((st) => st.phase);
  const setPhase = useRelayUpdateStore((st) => st.setPhase);
  const log = useRelayUpdateStore((st) => st.log);
  const append = useRelayUpdateStore((st) => st.appendLog);
  const clearLog = useRelayUpdateStore((st) => st.clearLog);
  const status = useRelayBuild();
  const s = status.data;
  const start = useStartRebuild();
  const fix = useFixRebuild();
  const [withAgent, setWithAgent] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [copied, setCopied] = useState(false);

  // Opening shows the update in progress (or how it ended) when there is one; otherwise it starts from the review, or
  // follows a rebuild that is already running.
  useEffect(() => {
    if (!open) return;
    setCopied(false);
    fix.reset();
    const current = useRelayUpdateStore.getState().phase;
    if (current.k !== 'review') {
      setShowLog(current.k === 'failed');
      return;
    }
    clearLog();
    setShowLog(false);
    start.reset();
    const agentToo = !!s?.needs.agent && !!s.agentRestartable;
    setWithAgent(agentToo);
    if (s?.job) void follow(s.job, s, agentToo);
    else if (autostart && s) void go(agentToo);
  }, [open]);

  const busy = isBusy(phase);

  /** Ends the update in failure; in the background, the pill turns red and a toast says so. */
  function fail(p: Extract<Phase, { k: 'failed' }>) {
    setPhase(p);
    if (inBackground()) {
      toast.error(t('relayBuild.toastFailed'), {
        description: p.message ?? undefined,
        id: 'relay-update',
        action: { label: t('relayBuild.toastOpen'), onClick: () => setOpen(true) },
      });
    } else {
      setShowLog(true);
    }
  }

  /** An update that needs no reload ended; in the background, a short toast says so and the pill goes back. */
  function finishQuietly(p: Extract<Phase, { k: 'done' }>) {
    void qc.invalidateQueries({ queryKey: relayBuildKey });
    if (inBackground()) {
      setPhase({ k: 'review' });
      toast.success(p.pulled ? t('relayBuild.phase.donePull') : t('relayBuild.phase.doneAgent'), {
        id: 'relay-update',
      });
    } else {
      setPhase(p);
    }
  }

  /** The new dashboard answers. In the background the reload waits for the user (a toast and the pill offer it). */
  function holdReload() {
    setPhase({ k: 'done', reload: true, held: true });
    toast.success(t('relayBuild.toastDone'), {
      description: t('relayBuild.toastDoneHint'),
      id: 'relay-update',
      duration: null,
      action: { label: t('relayBuild.reload'), onClick: () => window.location.reload() },
    });
  }

  /** Restarts the agent and waits for it to answer again. */
  async function restartAgent(
    at: RelayBuildStatus,
    me: number,
    rebuilt: boolean,
  ): Promise<boolean> {
    setPhase({ k: 'agent' });
    try {
      await restartHostAgent({ force: true, install: at.needs.install });
    } catch (e) {
      fail({ k: 'failed', id: null, message: describeError(e), rebuilt });
      return false;
    }
    const until = Date.now() + SWITCH_TIMEOUT_MS;
    await sleep(3_000);
    while (Date.now() < until && runSeq === me) {
      const now = await fetchRelayBuild().catch(() => null);
      if (now && !now.unavailable) return true;
      await sleep(2_000);
    }
    if (runSeq === me) {
      fail({
        k: 'failed',
        id: null,
        message: rebuilt ? t('relayBuild.rebuiltAgentTimeout') : t('relayBuild.agentTimeout'),
        rebuilt,
      });
    }
    return false;
  }

  /**
   * Follows an update to the end: its log (the pull, then the build), the switch to the new container, then the
   * agent if asked and the update left it behind. It keeps going while the dialog is closed.
   */
  async function follow(
    id: string,
    at: RelayBuildStatus,
    agentToo: boolean,
    job: { pulled: boolean; built: boolean } = { pulled: false, built: true },
  ) {
    const me = ++runSeq;
    setPhase({ k: 'building', id, ...job });
    const builtAt = at.built?.at ?? null;
    let from = 0;
    for (;;) {
      if (runSeq !== me) return;
      const p = await fetchRebuildProgress(id, from).catch(() => null);
      if (p) {
        append(p.log);
        from = p.next;
        if (p.state === 'failed') {
          fail({ k: 'failed', id, message: null });
          return;
        }
        if (p.state === 'ok' && p.log.length === 0) break;
        if (p.state === 'ok') continue;
      }
      await sleep(1_500);
    }
    // A pull that changed nothing the image holds: no new container to wait for.
    if (!job.built) {
      const now = await fetchRelayBuild().catch(() => null);
      if (runSeq !== me) return;
      if (agentToo && (now ?? at).needs.agent) {
        if (!(await restartAgent(now ?? at, me, false))) return;
      }
      finishQuietly({ k: 'done', reload: false, pulled: true });
      return;
    }
    // The container is replaced: wait for the new one (a newer build time) to answer.
    setPhase({ k: 'switching' });
    const until = Date.now() + SWITCH_TIMEOUT_MS;
    let ready = false;
    let latest: RelayBuildStatus | null = null;
    while (Date.now() < until && runSeq === me) {
      const now = await fetchRelayBuild().catch(() => null);
      if (now && !now.unavailable) latest = now;
      // A newer build answers; or the image was already current (compose had nothing to replace).
      if (
        (now?.built?.at && now.built.at !== builtAt) ||
        (now && !now.unavailable && !now.needs.dashboard)
      ) {
        ready = true;
        break;
      }
      await sleep(2_000);
    }
    if (runSeq !== me) return;
    if (!ready) {
      fail({ k: 'failed', id: null, message: t('relayBuild.timeout') });
      return;
    }
    // After a pull, the new Relay's own look says whether the agent is behind (and needs pnpm install).
    const agentAt = latest ?? at;
    if (agentToo && (job.pulled ? agentAt.needs.agent : true)) {
      if (!(await restartAgent(agentAt, me, true))) return;
    }
    if (inBackground()) return holdReload();
    setPhase({ k: 'done', reload: true });
    await sleep(1_200);
    if (inBackground()) return holdReload();
    window.location.reload();
  }

  async function go(agentToo: boolean) {
    if (!s) return;
    if (!s.needs.dashboard && !s.needs.pull) {
      if (!s.needs.agent || !s.agentRestartable) return setPhase({ k: 'review' });
      const me = ++runSeq;
      if (await restartAgent(s, me, false)) finishQuietly({ k: 'done', reload: false });
      return;
    }
    // mutateAsync, not mutate's callbacks: those are dropped when this dialog unmounts mid-update.
    const r = await start.mutateAsync().catch(() => null);
    if (!r) return setPhase({ k: 'review' });
    void follow(r.id, s, agentToo, r);
  }

  const copyLog = () => {
    void navigator.clipboard.writeText(log.join('\n')).then(() => {
      setCopied(true);
      toastCopied();
    });
  };

  /** While an update runs, closing sends it to the background. A finished update keeps its reload offer. */
  const close = () => {
    setOpen(false);
    if (busy || (phase.k === 'done' && phase.reload)) return;
    setPhase({ k: 'review' });
    toast.dismiss('relay-update');
    void qc.invalidateQueries({ queryKey: relayBuildKey });
  };

  const commits = s?.commits ?? [];
  const more = (s?.ahead ?? 0) - Math.min(commits.length, COMMITS_SHOWN);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('relayBuild.title')}</DialogTitle>
          <DialogDescription>{t('relayBuild.intro')}</DialogDescription>
        </DialogHeader>

        {phase.k === 'review' && s && (
          <div className="grid gap-4 text-sm">
            <section className="grid gap-1.5">
              <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
                <span>
                  {t('relayBuild.branch', {
                    branch: s.source?.branch ?? t('relayBuild.detached'),
                  })}{' '}
                  <span className="font-mono">{short(s.source?.commit)}</span>
                </span>
                <span>
                  {t('relayBuild.builtFrom', { commit: short(s.built?.commit) })}
                  {s.built?.branch ? ` (${s.built.branch})` : ''}
                </span>
              </p>
              {s.remote && s.remote.behind > 0 && (
                <div className="grid gap-1">
                  <h3 className="text-xs font-medium text-muted-foreground">
                    {t('relayBuild.remoteCommits', {
                      count: s.remote.behind,
                      upstream: s.remote.upstream,
                    })}
                  </h3>
                  <ul className="grid gap-0.5 rounded-surface border border-hairline p-2">
                    {s.remote.commits.slice(0, COMMITS_SHOWN).map((c) => (
                      <li key={c.sha} className="flex min-w-0 gap-2">
                        <span className="shrink-0 font-mono text-xs text-muted-foreground">
                          {c.sha}
                        </span>
                        <span className="truncate">{c.subject}</span>
                      </li>
                    ))}
                    {s.remote.behind > COMMITS_SHOWN && (
                      <li className="text-xs text-muted-foreground">
                        {t('relayBuild.moreCommits', { count: s.remote.behind - COMMITS_SHOWN })}
                      </li>
                    )}
                  </ul>
                  <p
                    className={cn(
                      'text-xs',
                      s.remote.blocked ? 'text-warning' : 'text-muted-foreground',
                    )}
                  >
                    {s.remote.blocked === 'diverged'
                      ? t('relayBuild.pullDiverged', { upstream: s.remote.upstream })
                      : s.remote.blocked === 'dirty'
                        ? t('relayBuild.pullDirty')
                        : t('relayBuild.pullHint', { upstream: s.remote.upstream })}
                  </p>
                </div>
              )}
              {s.remote?.fetchError && (
                <p className="text-xs text-muted-foreground">
                  {t('relayBuild.fetchError', { error: s.remote.fetchError })}
                </p>
              )}
              {s.ahead > 0 && (
                <div className="grid gap-1">
                  <h3 className="text-xs font-medium text-muted-foreground">
                    {t('relayBuild.commits', { count: s.ahead })}
                  </h3>
                  <ul className="grid gap-0.5 rounded-surface border border-hairline p-2">
                    {commits.slice(0, COMMITS_SHOWN).map((c) => (
                      <li key={c.sha} className="flex min-w-0 gap-2">
                        <span className="shrink-0 font-mono text-xs text-muted-foreground">
                          {c.sha}
                        </span>
                        <span className="truncate">{c.subject}</span>
                      </li>
                    ))}
                    {more > 0 && (
                      <li className="text-xs text-muted-foreground">
                        {t('relayBuild.moreCommits', { count: more })}
                      </li>
                    )}
                  </ul>
                </div>
              )}
              {s.needs.dashboard && s.changedFiles.dashboard === 0 && s.ahead === 0 && (
                <p className="text-xs text-muted-foreground">
                  {s.release
                    ? t('relayBuild.release', { version: s.release })
                    : t('relayBuild.unknownBase')}
                </p>
              )}
              {(s.source?.dirtyFiles ?? 0) > 0 && s.needs.dashboard && (
                <p className="text-xs text-muted-foreground">
                  {t('relayBuild.dirty', { count: s.source?.dirtyFiles ?? 0 })}
                </p>
              )}
            </section>

            <section className="grid gap-2">
              <h3 className="text-xs font-medium text-muted-foreground">
                {t('relayBuild.restarts')}
              </h3>
              <div className="grid gap-0.5">
                <span className="font-medium">{t('relayBuild.dashboard')}</span>
                <span className="text-xs text-muted-foreground">
                  {s.needs.dashboard
                    ? t('relayBuild.dashboardHint', { count: s.changedFiles.dashboard })
                    : t('relayBuild.dashboardUpToDate')}
                </span>
              </div>
              <label
                className={cn(
                  'flex items-start gap-3',
                  s.agentRestartable && s.needs.agent && s.needs.dashboard && 'cursor-pointer',
                )}
              >
                {s.needs.dashboard && (
                  <Switch
                    className="mt-0.5"
                    checked={withAgent}
                    disabled={!s.agentRestartable || !s.needs.agent}
                    onCheckedChange={setWithAgent}
                  />
                )}
                <span className="grid gap-0.5">
                  <span className="font-medium">{t('relayBuild.agent')}</span>
                  <span className="text-xs text-muted-foreground">
                    {s.needs.agent
                      ? t('relayBuild.agentHint', { count: s.changedFiles.agent })
                      : t('relayBuild.agentUpToDate')}
                  </span>
                  {s.needs.agent && s.needs.install && (
                    <span className="text-xs text-muted-foreground">
                      {t('relayBuild.agentInstall')}
                    </span>
                  )}
                  {s.needs.agent && !s.agentRestartable && (
                    <span className="text-xs text-warning">
                      {t('relayBuild.agentNotSupervised')}
                    </span>
                  )}
                </span>
              </label>
              {(withAgent || !s.needs.dashboard) && s.running.length > 0 && (
                <Alert>
                  <AlertDescription>
                    {t('relayBuild.running', { count: s.running.length })}
                    <ul className="mt-1 list-disc pl-5 text-xs">
                      {s.running.slice(0, 5).map((r) => (
                        <li key={r.id} className="truncate">
                          {r.title}
                        </li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              )}
            </section>

            {start.error && (
              <p className="text-sm text-destructive">{describeError(start.error)}</p>
            )}

            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={close}>
                {t('relayBuild.cancel')}
              </Button>
              <Button
                type="button"
                disabled={start.isPending || !relayUpdateStartable(s)}
                onClick={() => void go(withAgent)}
              >
                {start.isPending ? (
                  <Spinner className="size-3.5" aria-hidden />
                ) : (
                  <RefreshCw className="size-3.5" aria-hidden />
                )}
                {s.needs.pull
                  ? t('relayBuild.startUpdate')
                  : s.needs.dashboard
                    ? t('relayBuild.start')
                    : t('relayBuild.startAgentOnly')}
              </Button>
            </div>
          </div>
        )}

        {(busy || phase.k === 'done') && (
          <div className="grid gap-3 text-sm">
            <p className="flex items-center gap-2 font-medium" role="status">
              {phase.k === 'done' ? (
                <Check className="size-4 text-success" aria-hidden />
              ) : (
                <Spinner className="size-4" aria-hidden />
              )}
              {phase.k === 'building'
                ? phase.pulled
                  ? phase.built
                    ? t('relayBuild.phase.pullBuild')
                    : t('relayBuild.phase.pulling')
                  : t('relayBuild.phase.building')
                : phase.k === 'switching'
                  ? t('relayBuild.phase.switching')
                  : phase.k === 'agent'
                    ? t('relayBuild.phase.agent')
                    : phase.k === 'done' && phase.held
                      ? t('relayBuild.phase.ready')
                      : phase.k === 'done' && phase.reload
                        ? t('relayBuild.phase.done')
                        : phase.k === 'done' && phase.pulled
                          ? t('relayBuild.phase.donePull')
                          : t('relayBuild.phase.doneAgent')}
            </p>
            {log.length > 0 && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="justify-self-start"
                  onClick={() => setShowLog((v) => !v)}
                >
                  {showLog ? t('relayBuild.hideLog') : t('relayBuild.showLog')}
                </Button>
                {showLog ? (
                  <LogView lines={log} />
                ) : (
                  <p className="truncate font-mono text-xs text-muted-foreground">
                    {log.filter(Boolean).at(-1)}
                  </p>
                )}
              </>
            )}
            {busy && (
              <p className="text-xs text-muted-foreground">{t('relayBuild.backgroundHint')}</p>
            )}
            {busy && (
              <div className="flex justify-end">
                <Button type="button" variant="outline" onClick={close}>
                  <Minimize2 className="size-3.5" aria-hidden />
                  {t('relayBuild.background')}
                </Button>
              </div>
            )}
            {phase.k === 'done' && phase.held && (
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={close}>
                  {t('relayBuild.later')}
                </Button>
                <Button type="button" onClick={() => window.location.reload()}>
                  <RefreshCw className="size-3.5" aria-hidden />
                  {t('relayBuild.reload')}
                </Button>
              </div>
            )}
            {phase.k === 'done' && !phase.reload && (
              <div className="flex justify-end">
                <Button type="button" onClick={close}>
                  {t('relayBuild.close')}
                </Button>
              </div>
            )}
          </div>
        )}

        {phase.k === 'failed' && (
          <div className="grid gap-3 text-sm">
            <Alert variant="destructive">
              <AlertTitle>{t('relayBuild.failed')}</AlertTitle>
              <AlertDescription>{phase.message ?? t('relayBuild.failedHint')}</AlertDescription>
            </Alert>
            {log.length > 0 && <LogView lines={log.slice(-40)} />}
            {phase.id && (
              <p className="text-xs text-muted-foreground">
                {s?.fixWorkspaceId ? t('relayBuild.fixAiHint') : t('relayBuild.fixAiNoWorkspace')}
              </p>
            )}
            {fix.error && <p className="text-sm text-destructive">{describeError(fix.error)}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" onClick={close}>
                {t('relayBuild.close')}
              </Button>
              {log.length > 0 && (
                <Button type="button" variant="outline" onClick={copyLog}>
                  {copied ? (
                    <Check className="size-3.5" aria-hidden />
                  ) : (
                    <Copy className="size-3.5" aria-hidden />
                  )}
                  {copied ? t('relayBuild.copied') : t('relayBuild.copyLog')}
                </Button>
              )}
              {phase.rebuilt && (
                <Button type="button" variant="outline" onClick={() => window.location.reload()}>
                  <RefreshCw className="size-3.5" aria-hidden />
                  {t('relayBuild.reload')}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  clearLog();
                  toast.dismiss('relay-update');
                  setPhase({ k: 'review' });
                  void qc.invalidateQueries({ queryKey: relayBuildKey });
                }}
              >
                <RotateCw className="size-3.5" aria-hidden />
                {t('relayBuild.retry')}
              </Button>
              {phase.id && s?.fixWorkspaceId && (
                <Button
                  type="button"
                  disabled={fix.isPending}
                  onClick={() =>
                    fix.mutate(phase.id!, {
                      onSuccess: (r) => {
                        setOpen(false);
                        setPhase({ k: 'review' });
                        toast.dismiss('relay-update');
                        void navigate(sessionHref({ id: r.sessionId, workspaceId: r.workspaceId }));
                      },
                    })
                  }
                >
                  {fix.isPending ? (
                    <Spinner className="size-3.5" aria-hidden />
                  ) : (
                    <Wand2 className="size-3.5" aria-hidden />
                  )}
                  {t('relayBuild.fixAi')}
                </Button>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function LogView({ lines }: { lines: readonly string[] }) {
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);
  return (
    <pre
      ref={ref}
      className="max-h-72 overflow-auto rounded-surface border border-hairline bg-muted/40 p-2 font-mono text-2xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]"
    >
      {lines.join('\n')}
    </pre>
  );
}
