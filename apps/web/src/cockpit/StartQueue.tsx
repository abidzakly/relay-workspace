import { AlertTriangle, GitFork, Hourglass, Play, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useReducedMotion } from '@/workspace/useMedia';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { QueuedCardStart } from '@relay/shared';
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/api';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import {
  useCancelQueuedStart,
  useQueuedStartNow,
  useStackLinks,
  useStartQueue,
} from '@/lib/workflowApi';
import { StackLinkItem } from './StackLinkItem';
import { Spinner } from '@/components/loading';

/** How long a started item stays in the list before it clears itself. */
const STARTED_LINGER_MS = 8000;

/**
 * Stacked card starts from a bulk start, as one tile in the session dock: each waits for its parent card's branch to be
 * pushed, then starts from it. The tile opens a panel above the dock, so the queue never takes height from the chat.
 * Start one by hand (from the parent's branch as it is now), retry a failed one, or drop it. Also lists sessions that
 * wait for a card started before them (Start card, "Before a session").
 */
/** `align`: which edge the list opens from (`start` in the Focus rail, at the window's left). */
export function StartQueueTile({
  align = 'end',
  className,
}: { align?: 'start' | 'end'; className?: string } = {}) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const q = useStartQueue();
  const items = q.data ?? [];
  const links = useStackLinks().data ?? [];
  const total = items.length + links.length;
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (total === 0) setOpen(false);
  }, [total]);

  if (total === 0) return null;

  const waiting =
    items.filter((x) => x.status === 'queued' || x.status === 'starting').length +
    links.filter((l) => l.state === 'waiting').length;
  const failed =
    items.filter((x) => x.status === 'failed').length +
    links.filter((l) => l.state === 'failed').length;
  const starting = items.some((x) => x.status === 'starting');
  const summary =
    waiting > 0
      ? t('cockpit.queue.waiting', { count: waiting })
      : failed > 0
        ? t('cockpit.queue.failed', { count: failed })
        : t('cockpit.queue.started', { count: total });

  return (
    <div ref={root} className={cn('relative flex shrink-0', className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={t('cockpit.queue.open', { summary })}
        title={t('cockpit.queue.title')}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'relative grid place-items-center content-center gap-1 rounded-surface px-1.5 text-center',
          !className && 'w-20 sm:w-24',
          className && 'w-full py-1.5',
          'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          open
            ? 'bg-card text-foreground shadow-rest'
            : 'text-muted-foreground hover:bg-card/60 hover:text-foreground',
        )}
      >
        {failed > 0 && (
          <span
            aria-hidden
            className="absolute top-1.5 right-2 size-2 rounded-full bg-destructive ring-2 ring-card"
          />
        )}
        {starting ? (
          <Spinner className="size-5" aria-hidden />
        ) : (
          <Hourglass className="size-5" aria-hidden />
        )}
        <span
          className={cn(
            'w-full truncate text-2xs font-medium',
            failed > 0 && waiting === 0 && 'text-destructive',
          )}
        >
          {summary}
        </span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            id={panelId}
            role="region"
            aria-label={t('cockpit.queue.title')}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.98 }}
            transition={reduced ? { duration: 0.12 } : SPRING.settle}
            className={cn(
              'absolute bottom-full z-30 mb-3 grid max-h-[min(28rem,60dvh)] w-[min(22rem,calc(100vw-2rem))] grid-rows-[auto_minmax(0,1fr)] overflow-hidden rounded-surface border bg-popover shadow-float',
              align === 'start' ? 'left-0 origin-bottom-left' : 'right-0 origin-bottom-right',
            )}
          >
            <p className="px-3.5 pt-3 pb-1.5 type-micro text-muted-foreground">
              {t('cockpit.queue.title')}
            </p>
            <div className="grid content-start gap-1.5 overflow-y-auto px-2 pb-2">
              {items.map((it) => (
                <QueueItem key={it.id} it={it} onOpened={() => setOpen(false)} />
              ))}
              {links.map((l) => (
                <StackLinkItem key={l.id} link={l} />
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function QueueItem({ it, onOpened }: { it: QueuedCardStart; onOpened: () => void }) {
  const { t } = useTranslation();
  const startNow = useQueuedStartNow();
  const cancel = useCancelQueuedStart();
  const [showError, setShowError] = useState(false);
  const busy = startNow.isPending || cancel.isPending || it.status === 'starting';
  const error = startNow.error ?? cancel.error;
  const dismiss = cancel.mutate;

  // A started item has done its job: it clears itself after a moment, or as soon as its session is opened.
  useEffect(() => {
    if (it.status !== 'started') return;
    const timer = window.setTimeout(() => dismiss(it.id), STARTED_LINGER_MS);
    return () => window.clearTimeout(timer);
  }, [it.status, it.id, dismiss]);

  return (
    <div
      className={cn(
        'grid gap-1 rounded-lg border px-3 py-2 text-xs',
        it.status === 'failed' && 'border-destructive/40',
      )}
    >
      <div className="flex min-w-0 items-start gap-2">
        {it.status === 'failed' ? (
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden />
        ) : (
          <GitFork className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        )}
        <div className="grid min-w-0 flex-1">
          <span className="truncate font-medium" title={it.cardTitle}>
            {it.cardTitle}
          </span>
          <span className="truncate text-muted-foreground" title={it.parentBranch ?? undefined}>
            {t('cockpit.queue.after', { title: it.parentTitle })}
          </span>
        </div>
        {it.status !== 'starting' && (
          <button
            type="button"
            aria-label={t('cockpit.queue.remove', { title: it.cardTitle })}
            title={it.status === 'started' ? t('cockpit.queue.dismiss') : t('cockpit.queue.drop')}
            disabled={busy}
            onClick={() => cancel.mutate(it.id)}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
      {it.status === 'queued' && (
        <div className="flex items-center gap-2">
          <span className="flex-1 text-muted-foreground">{t('cockpit.queue.waitsForPush')}</span>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-xs"
            disabled={busy}
            title={t('cockpit.queue.startNowHint')}
            onClick={() => startNow.mutate({ id: it.id })}
          >
            <Play className="size-3" /> {t('cockpit.queue.startNow')}
          </Button>
        </div>
      )}
      {it.status === 'starting' && (
        <span className="flex items-center gap-1 text-muted-foreground">
          <Spinner className="size-3" aria-hidden /> {t('cockpit.queue.starting')}
        </span>
      )}
      {it.status === 'started' && it.sessionId && (
        <Link
          to={`/cockpit?session=${encodeURIComponent(it.sessionId)}${it.startedWorkspaceId ? `&ws=${encodeURIComponent(it.startedWorkspaceId)}` : ''}`}
          onClick={() => {
            dismiss(it.id);
            onOpened();
          }}
          className="text-primary-ink underline underline-offset-4"
        >
          {t('cockpit.queue.openStarted')}
        </Link>
      )}
      {it.status === 'failed' && (
        <>
          <button
            type="button"
            role="alert"
            aria-expanded={showError}
            onClick={() => setShowError((v) => !v)}
            className={cn('text-left text-destructive', !showError && 'truncate')}
            title={showError ? undefined : t('cockpit.queue.showError')}
          >
            {it.error ?? t('cockpit.queue.couldNotStart')}
          </button>
          <div className="flex flex-wrap gap-1">
            {it.errorCode === 'branch_exists' ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-xs"
                  disabled={busy}
                  onClick={() => startNow.mutate({ id: it.id, existing: 'reuse' })}
                >
                  {t('cockpit.queue.reuseBranch')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-xs"
                  disabled={busy}
                  onClick={() => startNow.mutate({ id: it.id, existing: 'replace' })}
                >
                  {t('cockpit.queue.resetBranch')}
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                variant="outline"
                className="h-6 px-2 text-xs"
                disabled={busy}
                onClick={() => startNow.mutate({ id: it.id })}
              >
                {t('cockpit.queue.tryAgain')}
              </Button>
            )}
          </div>
        </>
      )}
      {error && <p className="text-destructive">{describeError(error)}</p>}
    </div>
  );
}
