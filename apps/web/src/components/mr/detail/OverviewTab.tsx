import { ArrowRight, Wrench } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { MrDetail, MrHistory } from '@relay/shared';
import { Markdown } from '@/components/Markdown';
import { SourceNote } from '@/components/MrBits';
import { ActivityFeed } from '@/components/mr/history/ActivityFeed';
import { Thread, type ThreadContext } from '@/components/mr/Thread';
import { ThreadSuggestionsBar } from './ThreadSuggestionsBar';

function Block({
  title,
  note,
  children,
}: {
  title: string;
  note?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="grid min-w-0 gap-2.5">
      <h3 className="flex flex-wrap items-center gap-x-2 text-sm font-semibold">
        {title}
        {note}
      </h3>
      {children}
    </section>
  );
}

/**
 * What the MR is and what is still open: the description, the threads that need an answer, and the last few things
 * that happened (the whole timeline is one tab away).
 */
export function OverviewTab({
  d,
  ctx,
  history,
  onOpenCommit,
  onAllActivity,
  onFixAll,
  onFixThese,
}: {
  d: MrDetail;
  ctx: ThreadContext;
  history: MrHistory | undefined;
  onOpenCommit: (sha: string) => void;
  onAllActivity: () => void;
  /** "Fix all with agent": the open threads in one agent session. */
  onFixAll: () => void;
  /** "Fix all N threads now": these threads in one agent session. */
  onFixThese?: (ids: readonly string[]) => void;
}) {
  const { t } = useTranslation();
  const open = d.discussions.threads.filter((x) => x.resolvable && !x.resolved);
  const total = d.discussions.threads.length + (d.activity?.length ?? 0);
  return (
    <div className="grid min-w-0 gap-8">
      <Block
        title={t('mrDetail.description.title')}
        note={<SourceNote source={d.description.source} />}
      >
        {d.description.markdown ? (
          <Markdown
            source={d.description.markdown}
            repo={ctx.repo}
            {...(d.refs ? { refs: d.refs } : {})}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            {d.description.source === 'live'
              ? t('mrDetail.description.none')
              : t('mrDetail.description.notLive')}
          </p>
        )}
      </Block>

      {open.length > 0 && (
        <Block
          title={t('mrDetail.overview.openThreads', { count: open.length })}
          note={
            <button
              type="button"
              onClick={onFixAll}
              title={t('mrDetail.fixThreads.openHint')}
              className="ml-auto inline-flex items-center gap-1.5 rounded-control text-xs font-medium text-primary-ink hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <Wrench aria-hidden className="size-3.5" />
              {t('mrDetail.fixThreads.open')}
            </button>
          }
        >
          <ThreadSuggestionsBar
            repo={ctx.repo}
            iid={ctx.iid}
            threads={open.map((x) => x.id)}
            onFix={onFixThese ?? onFixAll}
          />
          <div className="grid gap-3">
            {open.map((x) => (
              <Thread key={x.id} d={x} ctx={ctx} />
            ))}
          </div>
        </Block>
      )}

      {total > 0 && (
        <Block title={t('mrDetail.overview.recent')}>
          <ActivityFeed
            threads={d.discussions.threads.filter((x) => !(x.resolvable && !x.resolved))}
            activity={d.activity ?? []}
            ctx={ctx}
            history={history}
            filter="all"
            limit={4}
            compactThreads
            onOpenCommit={onOpenCommit}
          />
          <button
            type="button"
            onClick={onAllActivity}
            className="inline-flex w-fit items-center gap-1.5 rounded-control text-sm font-medium text-primary-ink hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {t('mrDetail.overview.allActivity', { count: total })}
            <ArrowRight aria-hidden className="size-3.5" />
          </button>
        </Block>
      )}
    </div>
  );
}
