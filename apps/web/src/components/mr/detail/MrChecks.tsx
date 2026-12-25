import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleX,
  ExternalLink,
  LoaderCircle,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { MrDetail } from '@relay/shared';
import { MergePanel } from '@/components/MergePanel';
import { MrStatePanel } from '@/components/MrStatePanel';
import { SourceNote, useUserLabel } from '@/components/MrBits';
import { StackBlocks } from '@/components/StackBlocks';
import { StackRestack } from '@/components/StackRestack';
import { TimeAgo } from '@/components/TimeAgo';
import { cn, safeHref } from '@/lib/utils';

type Tone = 'ok' | 'warn' | 'bad' | 'busy' | 'idle';

const TONE: Record<Tone, { icon: LucideIcon; cls: string }> = {
  ok: { icon: CircleCheck, cls: 'text-success' },
  warn: { icon: CircleAlert, cls: 'text-warning' },
  bad: { icon: CircleX, cls: 'text-destructive' },
  busy: { icon: LoaderCircle, cls: 'text-primary-ink' },
  idle: { icon: CircleDashed, cls: 'text-muted-foreground' },
};

const RUNNING = new Set(['running', 'pending', 'created', 'preparing', 'waiting_for_resource']);

function Check({
  tone,
  title,
  children,
  action,
}: {
  tone: Tone;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const { icon: Icon, cls } = TONE[tone];
  return (
    <li className="grid min-w-0 grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2 gap-y-0.5 py-2.5">
      <Icon aria-hidden className={cn('mt-0.5 size-4', cls)} />
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <span className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{title}</span>
        {action}
      </div>
      {children && (
        <div className="col-start-2 min-w-0 text-xs text-muted-foreground">{children}</div>
      )}
    </li>
  );
}

const linkCls =
  'inline-flex shrink-0 items-center gap-1 rounded-control text-xs font-medium text-primary-ink hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

/**
 * Everything that decides "can this merge": one list of checks (approvals, pipeline, threads, conflicts, draft) with
 * the merge and close controls under it, then the stack and the linked card. The drawer's right rail from `lg` up;
 * the "Checks" tab below that.
 */
export function MrChecks({
  d,
  unresolved,
  onGoToThread,
  onFixAll,
}: {
  d: MrDetail;
  unresolved: number;
  onGoToThread: () => void;
  /** "Fix all with agent": the open threads in one agent session. */
  onFixAll: () => void;
}) {
  const { t } = useTranslation();
  const userLabel = useUserLabel();
  const { mr } = d;
  const approved = mr.reviewers.filter((r) => r.approved);
  const status = d.pipeline.value?.status ?? null;
  const pipeHref = safeHref(d.pipeline.value?.webUrl);
  const cardHref = safeHref(mr.card?.url);
  const open = mr.state === 'opened' || mr.state === 'locked';

  const pipeTone: Tone = !status
    ? 'idle'
    : status === 'success'
      ? 'ok'
      : status === 'failed'
        ? 'bad'
        : RUNNING.has(status)
          ? 'busy'
          : 'warn';

  return (
    <div className="grid min-w-0 content-start gap-5">
      <section aria-labelledby="mr-checks-title" className="grid min-w-0 gap-1">
        <h3 id="mr-checks-title" className="flex items-center gap-2 text-sm font-semibold">
          {t('mrDetail.checks.title')}
          <SourceNote source={d.approvals.source} />
        </h3>
        <ul className="divide-y divide-hairline">
          <Check
            tone={
              mr.reviewers.length === 0
                ? 'idle'
                : approved.length > 0
                  ? 'ok'
                  : open
                    ? 'warn'
                    : 'idle'
            }
            title={
              mr.reviewers.length === 0
                ? t('mrDetail.approvals.none')
                : approved.length > 0
                  ? t('mrDetail.checks.approvedBy', {
                      names: approved.map((r) => userLabel(r.username)).join(', '),
                    })
                  : t('mrDetail.checks.waitingApproval')
            }
          >
            {mr.reviewers.length > 0 && (
              <ul className="grid gap-0.5">
                {mr.reviewers.map((r) => (
                  <li key={r.username} className="flex min-w-0 items-baseline gap-1.5">
                    <span className="truncate">{userLabel(r.username)}</span>
                    <span>·</span>
                    <span className={cn(r.approved && 'text-success')}>
                      {r.approved
                        ? t('mrDetail.approvals.approved')
                        : r.commented
                          ? t('mrDetail.approvals.commented')
                          : t('mrDetail.approvals.noResponse')}
                    </span>
                    {r.approved && r.approvedAt != null && <TimeAgo at={r.approvedAt} />}
                  </li>
                ))}
              </ul>
            )}
          </Check>
          <Check
            tone={pipeTone}
            title={
              status ? t('mrDetail.checks.pipeline', { status }) : t('mrDetail.checks.noPipeline')
            }
            action={
              pipeHref && (
                <a className={linkCls} href={pipeHref} target="_blank" rel="noopener noreferrer">
                  {t('mrDetail.pipeline.open')}
                  <ExternalLink aria-hidden className="size-3" />
                </a>
              )
            }
          />
          {d.discussions.threads.some((x) => x.resolvable) && (
            <Check
              tone={unresolved > 0 ? 'warn' : 'ok'}
              title={
                unresolved > 0
                  ? t('mrDetail.unresolved.count', { count: unresolved })
                  : t('mrDetail.unresolved.none')
              }
              action={
                unresolved > 0 && (
                  <span className="flex flex-wrap items-center gap-3">
                    <button type="button" className={linkCls} onClick={onGoToThread}>
                      {t('mrDetail.checks.goToThread')}
                    </button>
                    <button
                      type="button"
                      className={linkCls}
                      onClick={onFixAll}
                      title={t('mrDetail.fixThreads.openHint')}
                    >
                      {t('mrDetail.fixThreads.open')}
                    </button>
                  </span>
                )
              }
            >
              {unresolved > 0 && t('mrDetail.checks.threadsNote')}
            </Check>
          )}
          {open && (
            <Check
              tone={mr.hasConflicts ? 'bad' : 'ok'}
              title={
                mr.hasConflicts ? t('mrDetail.checks.conflicts') : t('mrDetail.checks.noConflicts')
              }
              action={
                mr.hasConflicts && !mr.stack?.parentMoved && mr.stack?.parentIid == null ? (
                  <Link
                    to={`/mrs/${encodeURIComponent(mr.repoId)}/${mr.iid}/conflicts`}
                    className="text-sm font-medium underline underline-offset-2"
                  >
                    {t('mrDetail.restack.resolve.conflicts.button')}
                  </Link>
                ) : undefined
              }
            >
              {mr.hasConflicts && mr.stack?.parentIid != null && !mr.stack.parentMoved
                ? t('mrDetail.restack.resolve.conflicts.stackedHint')
                : null}
            </Check>
          )}
          {open && mr.draft && (
            <Check tone="warn" title={t('mrDetail.checks.draft')}>
              {t('mrDetail.checks.draftNote')}
            </Check>
          )}
        </ul>
      </section>

      <MergePanel d={d} />
      <MrStatePanel d={d} />
      <p className="text-xs text-muted-foreground">
        {t('mrDetail.approvals.rule', { mode: d.approvals.mode })}
      </p>

      <StackRestack d={d} />
      <StackBlocks d={d} />

      <section aria-labelledby="mr-card-title" className="grid min-w-0 gap-1.5 border-t pt-4">
        <h3 id="mr-card-title" className="text-sm font-semibold">
          {t('mrDetail.card.title')}
        </h3>
        {mr.card ? (
          <>
            <p className="text-sm [overflow-wrap:anywhere]">{mr.card.title}</p>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              {mr.card.status && (
                <span>{t('mrDetail.card.notionStatus', { status: mr.card.status })}</span>
              )}
              {mr.card.conflict ? (
                <span className="inline-flex items-center gap-1 text-destructive">
                  <TriangleAlert aria-hidden className="size-3" />
                  {t('mrDetail.card.linkConflict')}
                </span>
              ) : (
                <span>{t('mrDetail.card.linkedBy', { by: mr.card.matchBy })}</span>
              )}
            </p>
            {cardHref && (
              <a className={linkCls} href={cardHref} target="_blank" rel="noopener noreferrer">
                {t('mrDetail.card.openNotion')}
                <ExternalLink aria-hidden className="size-3" />
              </a>
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            {mr.isVersionMr ? t('mrDetail.card.versionMr') : t('mrDetail.card.orphan')}
          </p>
        )}
      </section>
    </div>
  );
}
