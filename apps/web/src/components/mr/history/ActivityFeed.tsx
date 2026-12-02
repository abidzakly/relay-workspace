import { ChevronDown, GitCommitHorizontal } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { ActivityEvent, Discussion, MrHistory } from '@relay/shared';
import { Avatar } from '@/components/mr/Avatar';
import { Thread, type ThreadContext } from '@/components/mr/Thread';
import { useUserLabel } from '@/components/MrBits';
import { TimeAgo } from '@/components/TimeAgo';
import { cn } from '@/lib/utils';
import { VersionCompare } from './VersionCompare';
import './history.css';

export const FEED_FILTERS = ['all', 'comments', 'history'] as const;
export type FeedFilter = (typeof FEED_FILTERS)[number];

/** Kinds whose GitLab text carries the detail (who was asked, the new title, …): shown under the line. */
const DETAIL_KINDS = new Set<ActivityEvent['kind']>([
  'review_requested',
  'assigned',
  'title_changed',
  'target_changed',
  'mentioned',
  'other',
]);

/** GitLab note markdown/HTML → one plain line (`[text](url)` → text, tags dropped). It is shown as text. */
function plain(body: string): string {
  return body
    .replace(/<[^>]*>/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function tone(kind: ActivityEvent['kind']): 'good' | 'push' | undefined {
  if (kind === 'approved' || kind === 'merged' || kind === 'resolved_all' || kind === 'ready')
    return 'good';
  if (kind === 'commits_added') return 'push';
  return undefined;
}

function Event({
  e,
  ctx,
  history,
  onOpenCommit,
}: {
  e: ActivityEvent;
  ctx: ThreadContext;
  history: MrHistory | undefined;
  onOpenCommit: (sha: string) => void;
}) {
  const { t } = useTranslation();
  const userLabel = useUserLabel();
  const [comparing, setComparing] = useState(false);
  const who = e.authorName ?? (e.author ? userLabel(e.author) : t('mrDetail.activity.someone'));
  const detail = DETAIL_KINDS.has(e.kind) ? plain(e.text) : '';
  const full = (short: string) =>
    history?.commits.find((c) => c.id.startsWith(short.toLowerCase()) || c.shortId === short);
  return (
    <li className="mr-feed-event grid min-w-0 gap-1.5 text-sm" data-tone={tone(e.kind)}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
        {e.author && <Avatar name={e.authorName ?? e.author} src={e.avatar ?? null} size="sm" />}
        <span className="min-w-0 text-muted-foreground">
          <Trans
            i18nKey={`mrDetail.activity.kinds.${e.kind}`}
            values={{ who }}
            {...(e.kind === 'commits_added' ? { count: e.count ?? 0 } : {})}
            components={[<span key="who" className="font-medium text-foreground" />]}
          />
        </span>
        <span className="text-xs text-muted-foreground">
          · <TimeAgo at={e.at} />
        </span>
      </div>
      {detail && (
        <p className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{detail}</p>
      )}
      {e.commits && e.commits.length > 0 && (
        <ul className="grid min-w-0 gap-1">
          {e.commits.map((c) => {
            const hit = c.shortId.includes('...') ? undefined : full(c.shortId);
            return (
              <li key={c.shortId} className="flex min-w-0 items-baseline gap-2 text-xs">
                <GitCommitHorizontal
                  aria-hidden
                  className="size-3.5 shrink-0 translate-y-0.5 text-muted-foreground"
                />
                {hit ? (
                  <button
                    type="button"
                    onClick={() => onOpenCommit(hit.id)}
                    aria-label={t('mrDetail.commits.showDiff', { sha: c.shortId })}
                    className="shrink-0 rounded-control font-mono text-primary-ink hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    {c.shortId}
                  </button>
                ) : (
                  <code
                    className="shrink-0 font-mono text-muted-foreground"
                    title={history ? t('mrDetail.commits.notInMr') : undefined}
                  >
                    {c.shortId}
                  </code>
                )}
                <span className="min-w-0 [overflow-wrap:anywhere]">{c.title}</span>
              </li>
            );
          })}
        </ul>
      )}
      {e.compare && (
        <div className="grid min-w-0 gap-2">
          <button
            type="button"
            aria-expanded={comparing}
            onClick={() => setComparing((o) => !o)}
            className="inline-flex w-fit items-center gap-1 rounded-control px-1 py-0.5 text-xs font-medium text-primary-ink hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {comparing ? t('mrDetail.activity.hideCompare') : t('mrDetail.activity.compare')}
            <ChevronDown
              aria-hidden
              className={cn(
                'size-3.5 transition-transform duration-200',
                comparing && 'rotate-180',
              )}
            />
          </button>
          {comparing && (
            <VersionCompare
              repo={ctx.repo}
              iid={ctx.iid}
              at={e.compare}
              anchorPrefix={`mr-version-${e.id}`}
            />
          )}
        </div>
      )}
    </li>
  );
}

/** A thread as one line (the overview's "latest activity"): who, where, the start of what they wrote. */
function ThreadLine({ d }: { d: Discussion }) {
  const { t } = useTranslation();
  const userLabel = useUserLabel();
  const first = d.notes[0];
  const last = d.notes[d.notes.length - 1];
  if (!first || !last) return null;
  const who =
    last.authorName ?? (last.author ? userLabel(last.author) : t('mrDetail.activity.someone'));
  const file = d.code?.path.split('/').pop();
  return (
    <li className="mr-feed-event grid min-w-0 gap-1 text-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
        <Avatar name={last.authorName ?? last.author} src={last.avatar ?? null} size="sm" />
        <span className="min-w-0 text-muted-foreground">
          <Trans
            i18nKey={file ? 'mrDetail.activity.commentedOn' : 'mrDetail.activity.commented'}
            values={{ who, file }}
            components={[
              <span key="who" className="font-medium text-foreground" />,
              <code key="file" className="font-mono text-xs text-foreground" />,
            ]}
          />
        </span>
        <span className="text-xs text-muted-foreground">
          · <TimeAgo at={last.createdAt} />
        </span>
      </div>
      <p className="line-clamp-2 min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">
        {plain(last.body)}
      </p>
    </li>
  );
}

type Item = { at: number; thread: Discussion } | { at: number; event: ActivityEvent };

/**
 * Comments and MR events on one timeline, oldest first, the way GitLab's Overview reads: a thread is a card on the
 * rail, an event a dot with one line ("Sam added 1 commit", its commits, "Compare with previous version").
 */
export function ActivityFeed({
  threads,
  activity,
  ctx,
  history,
  filter,
  limit,
  compactThreads,
  onOpenCommit,
}: {
  threads: readonly Discussion[];
  activity: readonly ActivityEvent[];
  ctx: ThreadContext;
  history: MrHistory | undefined;
  filter: FeedFilter;
  /** Only the last N items. */
  limit?: number;
  /** Threads as one line each (the overview), not full cards. */
  compactThreads?: boolean;
  onOpenCommit: (sha: string) => void;
}) {
  const { t } = useTranslation();
  const items = useMemo(() => {
    const out: Item[] = [];
    if (filter !== 'history')
      for (const d of threads) {
        // A one-line thread sorts by its latest reply; a full card where it started (GitLab's order).
        const note = compactThreads ? d.notes[d.notes.length - 1] : d.notes[0];
        out.push({ at: note?.createdAt ?? 0, thread: d });
      }
    if (filter !== 'comments') for (const e of activity) out.push({ at: e.at, event: e });
    out.sort((a, b) => a.at - b.at);
    return limit ? out.slice(-limit) : out;
  }, [threads, activity, filter, limit, compactThreads]);

  if (items.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        {filter === 'history' ? t('mrDetail.activity.emptyHistory') : t('mrDetail.activity.empty')}
      </p>
    );
  return (
    <ol className="mr-feed min-w-0">
      {items.map((it) =>
        'thread' in it ? (
          compactThreads ? (
            <ThreadLine key={it.thread.id} d={it.thread} />
          ) : (
            <li key={it.thread.id} className="min-w-0">
              <Thread d={it.thread} ctx={ctx} />
            </li>
          )
        ) : (
          <Event
            key={it.event.id}
            e={it.event}
            ctx={ctx}
            history={history}
            onOpenCommit={onOpenCommit}
          />
        ),
      )}
    </ol>
  );
}
