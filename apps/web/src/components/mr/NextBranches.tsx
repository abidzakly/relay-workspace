import { ArrowRight, Check, GitBranch } from 'lucide-react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { MrNextItem, MrNextReason } from '@relay/shared';
import { Badge } from '@/components/Badge';
import { Skeleton } from '@/components/loading';
import { describeError } from '@/lib/api';
import { mrCreatePath, useMrNext } from '@/lib/mrCreateApi';
import { formatAgoIn, formatDateTimeIn } from '@/lib/relativeTime';
import { useNow } from '@/lib/useNow';
import { cn } from '@/lib/utils';

/**
 * Create MR → "Up next", under the success banner: the branches to send next, numbered in the order to send them,
 * each with why it sits where it does and when it was started. One tap opens Create MR for that branch.
 */

const BADGE: Record<MrNextReason, 'default' | 'outline' | 'warning'> = {
  stacked_on_created: 'default',
  no_mr: 'outline',
  parent_without_mr: 'warning',
};
const DOT: Record<MrNextReason, string> = {
  stacked_on_created: 'bg-primary',
  no_mr: 'bg-foreground/35',
  parent_without_mr: 'bg-warning',
};

const num = (i: number) => String(i + 1).padStart(2, '0');
const stagger = (i: number): CSSProperties => ({ animationDelay: `${120 + i * 70}ms` });

function Started({ at }: { at: number | null }) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  if (at == null) return <span>{t('mrCreate.next.noDate')}</span>;
  const full = formatDateTimeIn(i18n.language, at);
  return (
    <time
      dateTime={new Date(at).toISOString()}
      title={t('mrCreate.next.startedTitle', { date: full })}
      className="cursor-help underline decoration-dotted decoration-foreground/30 underline-offset-2"
    >
      {t('mrCreate.next.started', { when: formatAgoIn(i18n.language, at, now) })}
    </time>
  );
}

function Meta({ item }: { item: MrNextItem }) {
  const { t } = useTranslation();
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
      <span>{t('mrCreate.next.commits', { count: item.commitCount })}</span>
      <span aria-hidden>·</span>
      <Started at={item.createdAt} />
    </span>
  );
}

function Why({ item, className }: { item: MrNextItem; className?: string }) {
  const { t } = useTranslation();
  return (
    <p className={cn('text-sm text-muted-foreground', className)}>
      {t(`mrCreate.next.why.${item.reason}`, { parent: item.parentBranch ?? '' })}
    </p>
  );
}

/** Two dots on a rail: the branch that just got its MR, and this one on top of it. */
function StackRail({ parent, branch }: { parent: string; branch: string }) {
  return (
    <div aria-hidden className="grid grid-cols-[0.75rem_minmax(0,1fr)] gap-x-2 text-xs">
      <span className="flex flex-col items-center pt-1">
        <span className="size-2 rounded-full bg-primary ring-4 ring-primary/15" />
        <span className="my-0.5 w-px flex-1 bg-linear-to-b from-primary/60 to-foreground/20" />
      </span>
      <span className="truncate pb-1.5 font-mono font-medium text-foreground">{branch}</span>
      <span className="flex justify-center">
        <span className="flex size-3 items-center justify-center rounded-full bg-success/15 text-success">
          <Check className="size-2.5" strokeWidth={3} />
        </span>
      </span>
      <span className="truncate font-mono text-muted-foreground">{parent}</span>
    </div>
  );
}

function Hero({ item, repo }: { item: MrNextItem; repo: string }) {
  const { t } = useTranslation();
  return (
    <Link
      to={mrCreatePath(repo, item.branch)}
      aria-label={t('mrCreate.next.open', { branch: item.branch })}
      className={cn(
        'arrow-link rise-in group relative grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-4 gap-y-3 overflow-hidden',
        'rounded-surface border border-l-2 border-l-primary bg-linear-to-br from-primary/[0.07] via-transparent to-transparent p-4',
        'transition-colors hover:border-primary/40 focus-visible:outline-2 focus-visible:outline-primary sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:p-5',
      )}
      style={stagger(0)}
    >
      <span className="text-4xl leading-none font-semibold text-primary/80 tabular-nums sm:text-5xl">
        {num(0)}
      </span>
      <span className="grid min-w-0 gap-2">
        <span className="flex flex-wrap items-center gap-2">
          <span className="type-micro text-primary">{t('mrCreate.next.first')}</span>
          <Badge variant={BADGE[item.reason]}>{t(`mrCreate.next.reason.${item.reason}`)}</Badge>
        </span>
        {item.reason === 'stacked_on_created' && item.parentBranch ? (
          <StackRail parent={item.parentBranch} branch={item.branch} />
        ) : (
          <span className="truncate font-mono text-base font-medium">{item.branch}</span>
        )}
        {item.card && <span className="truncate text-sm">{item.card.title}</span>}
        <Why item={item} />
        <Meta item={item} />
      </span>
      <span className="col-span-2 inline-flex h-9 items-center justify-center gap-1.5 justify-self-start rounded-md bg-primary px-3.5 text-sm font-medium text-primary-foreground transition-transform group-hover:-translate-y-px sm:col-span-1 sm:self-center">
        {t('mrCreate.next.create')}
        <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
      </span>
    </Link>
  );
}

function Row({ item, index, repo }: { item: MrNextItem; index: number; repo: string }) {
  const { t } = useTranslation();
  return (
    <li className="rise-in" style={stagger(index)}>
      <Link
        to={mrCreatePath(repo, item.branch)}
        aria-label={t('mrCreate.next.open', { branch: item.branch })}
        className="arrow-link flex items-center gap-3 rounded-md px-2 py-3 transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-primary"
      >
        <span className="w-7 shrink-0 text-lg font-semibold text-muted-foreground/60 tabular-nums">
          {num(index)}
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate font-mono text-sm font-medium">{item.branch}</span>
            {item.card && (
              <span className="hidden truncate text-xs text-muted-foreground sm:inline">
                {item.card.title}
              </span>
            )}
          </span>
          <Why item={item} className="text-xs" />
          <Meta item={item} />
        </span>
        <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
}

export function NextBranches({ repo, after }: { repo: string; after: string }) {
  const { t } = useTranslation();
  const q = useMrNext(repo, after, true);
  const items = q.data?.items ?? [];
  const [first, ...rest] = items;

  // The rest, under a small heading per reason (the order is already reason first).
  const groups: { reason: MrNextReason; rows: { item: MrNextItem; index: number }[] }[] = [];
  rest.forEach((item, i) => {
    const last = groups[groups.length - 1];
    const row = { item, index: i + 1 };
    if (last?.reason === item.reason) last.rows.push(row);
    else groups.push({ reason: item.reason, rows: [row] });
  });

  return (
    <section
      aria-labelledby="mr-next-title"
      aria-busy={q.isPending}
      className="rise-in grid gap-4 rounded-surface border bg-card p-4 sm:p-5"
    >
      <header className="grid gap-1">
        <span className="type-micro inline-flex items-center gap-1.5 text-muted-foreground">
          <GitBranch className="size-3.5" aria-hidden />
          {t('mrCreate.next.eyebrow')}
        </span>
        <h2 id="mr-next-title" className="text-lg font-semibold tracking-tight">
          {t('mrCreate.next.title')}
        </h2>
        {q.data && items.length > 0 && (
          <p className="text-sm text-muted-foreground">
            {t('mrCreate.next.summary', { count: items.length })}
          </p>
        )}
      </header>

      {q.isPending && (
        <div className="grid gap-3" role="status">
          <span className="sr-only">{t('mrCreate.next.loading')}</span>
          <Skeleton className="h-28 w-full rounded-surface" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-4/5" />
        </div>
      )}

      {q.error && (
        <p className="text-sm text-destructive wrap-anywhere">
          {t('mrCreate.next.error', { error: describeError(q.error) })}
        </p>
      )}

      {q.data && items.length === 0 && (
        <p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
          <span className="flex size-5 items-center justify-center rounded-full bg-success/15 text-success">
            <Check className="size-3" strokeWidth={3} aria-hidden />
          </span>
          {t('mrCreate.next.empty')}
        </p>
      )}

      {first && <Hero item={first} repo={repo} />}

      {groups.map((g) => (
        <div key={`${g.reason}-${g.rows[0]!.index}`} className="grid gap-1">
          <h3 className="type-micro flex items-center gap-2 px-2 text-muted-foreground">
            <span aria-hidden className={cn('size-1.5 rounded-full', DOT[g.reason])} />
            {t(`mrCreate.next.reason.${g.reason}`)}
          </h3>
          <ol className="grid divide-y divide-border/60">
            {g.rows.map((r) => (
              <Row key={r.item.branch} item={r.item} index={r.index} repo={repo} />
            ))}
          </ol>
        </div>
      ))}

      {q.data?.truncated && (
        <p className="text-xs text-muted-foreground">{t('mrCreate.next.truncated')}</p>
      )}
    </section>
  );
}
