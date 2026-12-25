import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { AppEvent, JobKind } from '@relay/shared';
import { queryClient } from '@/lib/queryClient';
import { getEventStream } from '@/lib/sse';
import { jobToastId, notificationShowsToast, notificationToast } from './notificationToast';
import { toast } from './store';

/**
 * Live news from the event stream, as toasts, wherever you are: every server notification (an approval, a comment, a
 * failed pipeline, ...), a release that shipped, a build that finished, a job that failed. Job news fires once per job
 * and outcome, so a resumed stream replaying the same event stays quiet, and it shares one toast per job
 * (`job:<id>`): a build's "finished" turns into its "uploaded, send to QA" in place. A successful release job says
 * nothing here: `release.done` already did. Server notifications follow the per-event toggles in Settings →
 * Notifications (the server sends only those switched on); an agent's finished turn never toasts.
 */

const seen = new Set<string>();
const once = (key: string) => {
  if (seen.has(key)) return false;
  seen.add(key);
  if (seen.size > 200) seen.delete(seen.values().next().value as string);
  return true;
};

/** The job's kind, if any cached query holds it (the event itself does not say). */
function jobKind(jobId: string): JobKind | null {
  const look = (v: unknown, depth: number): JobKind | null => {
    if (!v || typeof v !== 'object' || depth > 3) return null;
    if (Array.isArray(v)) {
      for (const x of v) {
        const k = look(x, depth + 1);
        if (k) return k;
      }
      return null;
    }
    const o = v as Record<string, unknown>;
    if (o.id === jobId && (o.kind === 'release' || o.kind === 'build')) return o.kind;
    for (const x of Object.values(o)) {
      const k = look(x, depth + 1);
      if (k) return k;
    }
    return null;
  };
  for (const q of queryClient.getQueryCache().getAll()) {
    const k = look(q.state.data, 0);
    if (k) return k;
  }
  return null;
}

export function useToastEvents(): void {
  const navigate = useNavigate();
  const { t } = useTranslation();
  useEffect(
    () =>
      getEventStream().subscribe((event: AppEvent) => {
        if (event.type === 'notification') {
          if (!notificationShowsToast(event.event)) return;
          const {
            type = 'info',
            title,
            ...rest
          } = notificationToast(event, {
            label: t('toast.open'),
            onClick: (url) => void navigate(url),
          });
          toast[type](title, rest);
          return;
        }
        if (event.type === 'release.done') {
          if (event.dryRun || !once(`release:${event.jobId}`)) return;
          toast.success(
            event.version
              ? t('toast.events.releaseDone', { version: event.version })
              : t('toast.events.releaseDoneNoVersion'),
            {
              description: t('toast.events.releaseDoneDetail', {
                repo: event.repoId,
                mode: event.mode,
              }),
              action: { label: t('toast.open'), onClick: () => void navigate('/release') },
              id: jobToastId(event.jobId),
            },
          );
          return;
        }
        if (event.type !== 'job.updated') return;
        if (event.status !== 'succeeded' && event.status !== 'failed') return;
        if (!once(`job:${event.jobId}:${event.status}`)) return;
        const kind = jobKind(event.jobId);
        const to = kind === 'release' ? '/release' : kind === 'build' ? '/builds' : null;
        const action = to
          ? { label: t('toast.open'), onClick: () => void navigate(to) }
          : undefined;
        if (event.status === 'failed') {
          toast.error(
            kind === 'build' ? t('toast.events.buildFailed') : t('toast.events.jobFailed'),
            {
              action,
              id: jobToastId(event.jobId),
              ...(event.currentStep
                ? { description: t('toast.events.atStep', { step: event.currentStep }) }
                : {}),
            },
          );
        } else if (kind === 'build') {
          toast.success(t('toast.events.buildDone'), { action, id: jobToastId(event.jobId) });
        }
      }),
    [navigate, t],
  );
}
