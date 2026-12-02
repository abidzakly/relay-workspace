import { useEffect, useMemo, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link, Outlet, useLocation, useSearchParams } from 'react-router';
import { INBOX_STATE_FILTERS, type InboxMr, type InboxStateFilter } from '@relay/shared';
import {
  Check,
  ChevronDown,
  Hourglass,
  MessageSquare,
  MessageSquareWarning,
  ScanSearch,
  SlidersHorizontal,
  Tag,
  TriangleAlert,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { NoIdentityNotice } from '@/components/MonthFilter';
import { ActionBadge, pipelineLook, useUserLabel } from '@/components/MrBits';
import { TimeAgo } from '@/components/TimeAgo';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { describeError } from '@/lib/api';
import { useMrInbox, type InboxFilters } from '@/lib/mrApi';
import { reviewLink } from '@/lib/reviewApi';
import { cn } from '@/lib/utils';
import { groupByStack, stackWaitLabel, type MrGroup } from '@/lib/mrStacks';
import { rememberStacks } from '@/lib/mrStackProgress';
import { ReadyForMrPanel } from '@/overview/ReadyForMrPanel';
import { PageTitle } from '@/components/PageTitle';
import { PageLoader } from '@/components/loading';
import { Dropdown } from '@/components/Dropdown';
import { Segmented } from '@/components/mr/history/Segmented';
import {
  DRAFT_FILTERS,
  INBOX_SORTS,
  INBOX_TABS,
  PIPELINE_FILTERS,
  STALE_FILTERS,
  anyLocalFilter,
  inTab,
  localParams,
  matchesLocal,
  moreFiltersSet,
  readLocalFilters,
  sortInbox,
  type LocalFilters,
} from '@/lib/mrInboxFilters';

function isState(v: string | null): v is InboxStateFilter {
  return v !== null && (INBOX_STATE_FILTERS as readonly string[]).includes(v);
}

function Filter({
  name,
  label,
  value,
  onChange,
  children,
}: {
  name: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  children: React.ReactNode;
}) {
  const id = `inbox-filter-${name}`;
  return (
    <div className="grid min-w-0 gap-1">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      <Select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full truncate pr-7 sm:w-44"
      >
        {children}
      </Select>
    </div>
  );
}

const TONE_TEXT = {
  success: 'text-success',
  warning: 'text-warning',
  destructive: 'text-destructive',
  secondary: 'text-muted-foreground',
} as const;

/**
 * One MR in two lines: the title with its one status chip, then a single quiet line of signals (where, how long,
 * approvals, pipeline, open threads, unread) that only speaks up in colour when something needs attention. Card,
 * labels and the GitLab host are extra detail, shown from `sm:` up.
 */
function Row({ m, search, inStack }: { m: InboxMr; search: string; inStack?: boolean }) {
  const { t: tr } = useTranslation();
  const userLabel = useUserLabel();
  const t = m.timing;
  const wait = stackWaitLabel(m);
  const open = t.phase === 'open' ? t.openFor : null;
  const finished = t.phase !== 'open' ? t.finishedAfter : null;
  const approved = m.reviewers.filter((r) => r.approved).length;
  const pipe = m.headPipeline ? pipelineLook(m.headPipeline.status) : null;
  const PipeIcon = pipe?.icon;
  return (
    <li className="group relative">
      <Link
        to={{ pathname: `/mrs/${m.repoId}/${m.iid}`, search }}
        className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-hairline bg-card px-3 py-2.5 text-card-foreground transition-colors outline-none hover:border-border hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring sm:px-4 sm:py-3"
      >
        <div className="flex min-w-0 items-start gap-3">
          <span
            className="line-clamp-2 min-w-0 flex-1 text-[0.95rem] leading-snug font-medium [overflow-wrap:anywhere]"
            title={m.title}
          >
            {inStack && m.stack && (
              <span
                className={cn(
                  'mr-1.5 inline-grid size-5 translate-y-[-1px] place-items-center rounded-control font-mono text-2xs tabular-nums',
                  m.stack.position === 1
                    ? 'bg-success/15 text-success'
                    : 'bg-muted text-muted-foreground',
                )}
                title={tr('mrInbox.row.mergeOrder')}
              >
                {m.stack.position}
              </span>
            )}
            {m.title}
          </span>
          <span className="shrink-0">
            <ActionBadge action={m.action} />
          </span>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pr-16 text-xs text-muted-foreground sm:pr-24">
          <span className="min-w-0 truncate">
            {m.repoName} · !{m.iid}
          </span>
          {open && (
            <span
              className={cn(
                'shrink-0 tabular-nums',
                open.level === 'red' && 'font-medium text-destructive',
                open.level === 'amber' && 'font-medium text-warning',
              )}
            >
              {tr('mrInbox.row.openFor', { age: open.label })}
            </span>
          )}
          {finished && (
            <span className="shrink-0">
              {tr(`mrInbox.row.finished_${finished.kind}`, {
                age: `${finished.approx ? '~' : ''}${finished.label}`,
              })}
            </span>
          )}
          {m.reviewers.length > 0 && (
            <span
              className={cn(
                'inline-flex shrink-0 items-center gap-1 tabular-nums',
                approved > 0 && 'text-success',
              )}
              title={tr('mrInbox.row.approvals', { approved, total: m.reviewers.length })}
            >
              <Check aria-hidden className="size-3" />
              {approved}/{m.reviewers.length}
            </span>
          )}
          {pipe && PipeIcon && m.headPipeline && (
            <span
              className={cn('inline-flex shrink-0 items-center gap-1', TONE_TEXT[pipe.variant])}
            >
              <PipeIcon aria-hidden className="size-3" />
              {m.headPipeline.status}
            </span>
          )}
          {(m.unresolvedCount ?? 0) > 0 && (
            <span className="inline-flex shrink-0 items-center gap-1 text-warning">
              <MessageSquareWarning aria-hidden className="size-3" />
              {tr('mrInbox.row.unresolved', { count: m.unresolvedCount })}
            </span>
          )}
          {m.unreadNotes > 0 && (
            <span className="inline-flex shrink-0 items-center gap-1 font-medium text-primary-ink">
              <MessageSquare aria-hidden className="size-3" />
              {tr('mrInbox.row.unread', { count: m.unreadNotes })}
            </span>
          )}
          {m.hasConflicts && (
            <span className="inline-flex shrink-0 items-center gap-1 text-destructive">
              <TriangleAlert aria-hidden className="size-3" />
              {tr('mrInbox.row.conflicts')}
            </span>
          )}
          {wait && (
            <span
              className="inline-flex shrink-0 items-center gap-1 text-warning"
              title={tr('mrInbox.row.blockedTitle')}
            >
              <Hourglass aria-hidden className="size-3" />
              {wait}
            </span>
          )}
          {m.isVersionMr && <span className="shrink-0">{tr('mrInbox.row.versionMr')}</span>}
          {m.card?.conflict && (
            <span className="inline-flex shrink-0 items-center gap-1 text-destructive">
              <TriangleAlert aria-hidden className="size-3" />
              {tr('mrInbox.row.linkConflict')}
            </span>
          )}
          {m.author && (
            <span
              className="max-w-40 shrink-0 truncate"
              title={tr('mrInbox.row.authorTitle', { name: m.author })}
            >
              {tr('mrInbox.row.by', { name: userLabel(m.author) })}
            </span>
          )}
          {t.lastComment && (
            <span className="hidden shrink-0 items-center gap-1 md:inline-flex">
              <MessageSquare aria-hidden className="size-3" />
              <TimeAgo at={t.lastComment.at} />
              {t.lastComment.by ? ` ${userLabel(t.lastComment.by)}` : ''}
            </span>
          )}
          {m.labels && m.labels.length > 0 && (
            <span className="hidden min-w-0 truncate sm:inline" title={m.labels.join(', ')}>
              <Tag aria-hidden className="mr-1 inline size-3" />
              {m.labels.join(', ')}
            </span>
          )}
          {m.card && (
            <span className="hidden min-w-0 truncate 2xl:inline" title={m.card.title}>
              {tr('mrInbox.row.card', { title: m.card.title })}
            </span>
          )}
        </div>
      </Link>
      {/* A sibling of the card link (a link inside a link is invalid): jumps straight into the review session. */}
      <Link
        {...reviewLink(m.repoId, m.iid, `/mrs${search}`, 'MR Inbox')}
        aria-label={tr('mrInbox.row.reviewAria', { iid: m.iid })}
        title={tr('mrInbox.row.reviewTitle')}
        className="absolute right-1.5 bottom-1.5 inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-[opacity,background-color,color] duration-150 hover:bg-primary/10 hover:text-primary-ink focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:right-2 sm:bottom-2 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100"
      >
        <ScanSearch className="size-4" aria-hidden />
        <span className="hidden sm:inline">{tr('mrInbox.row.review')}</span>
      </Link>
    </li>
  );
}

/**
 * One list group. A stack is drawn as a pile: dependents on top, the parent (`#1`, the only mergeable one) at the
 * bottom, joined by a connector line. Merge is one at a time, parent first.
 */
export function MrGroupView({ g, search }: { g: MrGroup; search: string }) {
  const { t } = useTranslation();
  if (!g.stacked) return <Row m={g.items[0]!} search={search} />;
  return (
    <li className="rounded-surface border border-dashed p-2">
      <p className="px-1 pb-2 text-xs text-muted-foreground">
        {t('mrInbox.stack.header', { count: g.items.length })}
      </p>
      <ol className="relative flex flex-col gap-2 pl-4" aria-label={t('mrInbox.stack.aria')}>
        <span aria-hidden className="absolute top-4 bottom-4 left-1.5 w-px bg-border" />
        {g.items.map((m) => (
          <Row key={`${m.repoId}#${m.iid}`} m={m} search={search} inStack />
        ))}
      </ol>
    </li>
  );
}

const SECTIONS = ['yours', 'waiting', 'done'] as const;

/** A pill that switches one yes/no filter (`aria-pressed`). */
function Toggle({
  on,
  onChange,
  icon,
  children,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      className={cn(
        'inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-[background-color,color,transform] duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-[0.97] motion-reduce:active:scale-100 [&_svg]:size-3.5',
        on
          ? 'border-primary/40 bg-primary/10 text-primary-ink'
          : 'border-hairline text-muted-foreground hover:bg-accent hover:text-foreground',
      )}
    >
      {icon}
      {children}
    </button>
  );
}

/** MR Inbox: all MRs of all repos, "needs your action" first. The detail drawer is the nested route. */
export function MrInbox() {
  const { t } = useTranslation();
  // Warm the drawer's chunk so the first open slides in at once instead of waiting on the network.
  useEffect(() => {
    void import('@/views/MrDetail');
  }, []);
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const filters: InboxFilters = {
    repo: params.get('repo') ?? '',
    state: isState(params.get('state')) ? (params.get('state') as InboxStateFilter) : 'open',
    reviewer: params.get('reviewer') ?? '',
  };
  const local = readLocalFilters(params);
  const [more, setMore] = useState(() => moreFiltersSet(local));
  const q = useMrInbox(filters);
  const seenStacks = q.data?.stacks;
  useEffect(() => {
    if (seenStacks) rememberStacks(seenStacks);
  }, [seenStacks]);
  const setMany = (kv: Record<string, string>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(kv)) {
          if (v && !(k === 'state' && v === 'open')) next.set(k, v);
          else next.delete(k);
        }
        return next;
      },
      { replace: true },
    );
  const set = (k: keyof InboxFilters, v: string) => setMany({ [k]: v });
  const setLocal = (f: Partial<LocalFilters>) => setMany(localParams(f));

  const paramsKey = params.toString();
  const { items, tabCounts, authors, labels } = useMemo(() => {
    const now = Date.now();
    const all = q.data?.items ?? [];
    const f = readLocalFilters(new URLSearchParams(paramsKey));
    const matching = all.filter((m) => matchesLocal(m, f, now));
    return {
      items: sortInbox(
        matching.filter((m) => inTab(m, f.tab)),
        f.sort,
      ),
      tabCounts: Object.fromEntries(
        INBOX_TABS.map((tab) => [tab, matching.filter((m) => inTab(m, tab)).length]),
      ) as Record<(typeof INBOX_TABS)[number], number>,
      authors: [...new Set(all.map((m) => m.author).filter((a): a is string => !!a))].sort(),
      labels: [...new Set(all.flatMap((m) => m.labels ?? []))].sort((a, b) => a.localeCompare(b)),
    };
  }, [q.data, paramsKey]);
  const yours = useMemo(() => items.filter((m) => m.action.yours), [items]);
  const groups = useMemo(() => groupByStack(items), [items]);
  // "Needs me first" reads as three piles; any other order is one list (sections would break the order).
  const sections = useMemo(() => {
    if (local.sort !== 'priority') return [{ id: null, groups }];
    const pile = { yours: [] as MrGroup[], waiting: [] as MrGroup[], done: [] as MrGroup[] };
    for (const g of groups) {
      if (g.items.some((m) => m.action.yours)) pile.yours.push(g);
      else if (g.items.some((m) => m.state === 'opened' || m.state === 'locked'))
        pile.waiting.push(g);
      else pile.done.push(g);
    }
    return SECTIONS.map((id) => ({ id, groups: pile[id] })).filter((x) => x.groups.length > 0);
  }, [groups, local.sort]);
  const filtered =
    filters.repo || filters.reviewer || filters.state !== 'open' || anyLocalFilter(local);

  return (
    <div className="mx-auto flex max-w-5xl min-w-0 flex-col gap-4">
      <div>
        <PageTitle>{t('mrInbox.title')}</PageTitle>
        <p className="text-sm text-muted-foreground">
          <Trans i18nKey="mrInbox.intro" components={[<em key="you" />]} />
        </p>
      </div>

      <NoIdentityNotice />
      <ReadyForMrPanel hideWhenEmpty />

      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Segmented
          label={t('mrInbox.tabs.label')}
          value={local.tab}
          onChange={(tab) => setLocal({ tab })}
          options={INBOX_TABS.map((tab) => ({
            value: tab,
            label: q.data
              ? `${t(`mrInbox.tabs.${tab}`)} · ${tabCounts[tab]}`
              : t(`mrInbox.tabs.${tab}`),
          }))}
        />
        <Toggle
          on={local.needsMe}
          onChange={(needsMe) => setLocal({ needsMe })}
          icon={<Hourglass aria-hidden />}
        >
          {t('mrInbox.filters.needsMe')}
        </Toggle>
        <Toggle
          on={local.unresolved}
          onChange={(unresolved) => setLocal({ unresolved })}
          icon={<MessageSquareWarning aria-hidden />}
        >
          {t('mrInbox.filters.unresolved')}
        </Toggle>
        <span className="ml-auto">
          <Dropdown
            size="sm"
            align="right"
            label={t('mrInbox.filters.sort')}
            value={local.sort}
            onChange={(sort) => setLocal({ sort })}
            options={INBOX_SORTS.map((v) => ({ value: v, label: t(`mrInbox.sortOpts.${v}`) }))}
          />
        </span>
      </div>

      {local.tab === 'review' && (
        <p className="-mt-2 text-xs text-muted-foreground">
          <Trans
            i18nKey="mrInbox.reviewsHint"
            components={[
              <Link
                key="reviews"
                to="/reviews"
                className="font-medium text-primary-ink underline-offset-4 hover:underline"
              />,
            ]}
          />
        </p>
      )}

      <div className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap sm:items-end sm:gap-3">
        <Filter
          name="repo"
          label={t('mrInbox.filters.repo')}
          value={filters.repo}
          onChange={(v) => set('repo', v)}
        >
          <option value="">{t('mrInbox.filters.any')}</option>
          {(q.data?.repos ?? []).map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </Filter>
        <Filter
          name="state"
          label={t('mrInbox.filters.state')}
          value={filters.state}
          onChange={(v) => set('state', v)}
        >
          {INBOX_STATE_FILTERS.map((st) => (
            <option key={st} value={st}>
              {t(`mrInbox.states.${st}`)}
            </option>
          ))}
        </Filter>
        <Filter
          name="reviewer"
          label={t('mrInbox.filters.reviewer')}
          value={filters.reviewer}
          onChange={(v) => set('reviewer', v)}
        >
          <option value="">{t('mrInbox.filters.any')}</option>
          {(q.data?.reviewers ?? []).map((r) => (
            <option key={r} value={r}>
              @{r}
            </option>
          ))}
        </Filter>
        <button
          type="button"
          aria-expanded={more}
          aria-controls="inbox-more-filters"
          onClick={() => setMore((o) => !o)}
          className="col-span-3 inline-flex h-9 items-center gap-1.5 self-end rounded-lg px-2.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:col-span-1"
        >
          <SlidersHorizontal aria-hidden className="size-4" />
          {more ? t('mrInbox.filters.fewer') : t('mrInbox.filters.more')}
          <ChevronDown
            aria-hidden
            className={cn('size-3.5 transition-transform duration-200', more && 'rotate-180')}
          />
        </button>
      </div>

      {more && (
        <div
          id="inbox-more-filters"
          className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-end sm:gap-3"
        >
          <Filter
            name="author"
            label={t('mrInbox.filters.author')}
            value={local.author}
            onChange={(author) => setLocal({ author })}
          >
            <option value="">{t('mrInbox.filters.any')}</option>
            {authors.map((a) => (
              <option key={a} value={a}>
                @{a}
              </option>
            ))}
          </Filter>
          <Filter
            name="pipeline"
            label={t('mrInbox.filters.pipeline')}
            value={local.pipeline}
            onChange={(v) => setLocal({ pipeline: v as LocalFilters['pipeline'] })}
          >
            <option value="">{t('mrInbox.filters.any')}</option>
            {PIPELINE_FILTERS.map((v) => (
              <option key={v} value={v}>
                {t(`mrInbox.pipelineOpts.${v}`)}
              </option>
            ))}
          </Filter>
          <Filter
            name="draft"
            label={t('mrInbox.filters.draft')}
            value={local.draft}
            onChange={(v) => setLocal({ draft: v as LocalFilters['draft'] })}
          >
            <option value="">{t('mrInbox.filters.any')}</option>
            {DRAFT_FILTERS.map((v) => (
              <option key={v} value={v}>
                {t(`mrInbox.draftOpts.${v}`)}
              </option>
            ))}
          </Filter>
          <Filter
            name="stale"
            label={t('mrInbox.filters.stale')}
            value={local.stale}
            onChange={(v) => setLocal({ stale: v as LocalFilters['stale'] })}
          >
            <option value="">{t('mrInbox.filters.any')}</option>
            {STALE_FILTERS.map((v) => (
              <option key={v} value={v}>
                {t(`mrInbox.staleOpts.d${v}`)}
              </option>
            ))}
          </Filter>
          <div className="col-span-2 grid min-w-0 gap-1">
            <span className="text-xs text-muted-foreground">{t('mrInbox.filters.labels')}</span>
            <Dropdown
              multiple
              searchable
              size="sm"
              icon={Tag}
              label={t('mrInbox.filters.labels')}
              allLabel={t('mrInbox.filters.any')}
              value={local.labels}
              onChange={(v) => setLocal({ labels: v })}
              options={labels.map((l) => ({ value: l, label: l }))}
              placeholder={
                local.labels.length
                  ? t('mrInbox.filters.labelsPicked', { count: local.labels.length })
                  : t('mrInbox.filters.any')
              }
              footer={
                labels.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-muted-foreground">
                    {t('mrInbox.filters.noLabels')}
                  </p>
                ) : undefined
              }
            />
          </div>
        </div>
      )}

      {q.error && (
        <Alert variant="destructive">
          <AlertTitle>{t('mrInbox.loadError')}</AlertTitle>
          <AlertDescription>{describeError(q.error)}</AlertDescription>
        </Alert>
      )}
      {q.isPending && <PageLoader skeleton="rows" />}
      {q.data && (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {t('mrInbox.count', { count: items.length })} ·{' '}
            {t('mrInbox.needYou', { count: yours.length })}
          </p>
          {filtered && (
            <button
              type="button"
              className="shrink-0 text-sm text-primary-ink underline-offset-4 hover:underline"
              onClick={() => setParams({}, { replace: true })}
            >
              {t('mrInbox.filters.clear')}
            </button>
          )}
        </div>
      )}
      {q.data && items.length === 0 && (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          {q.data.items.length > 0 && filtered ? t('mrInbox.emptyFiltered') : t('mrInbox.empty')}
        </p>
      )}
      <div className="grid gap-6">
        {sections.map((sec) => (
          <section
            key={sec.id ?? 'all'}
            aria-labelledby={sec.id ? `inbox-section-${sec.id}` : undefined}
            className="grid gap-2"
          >
            {sec.id && (
              <h2
                id={`inbox-section-${sec.id}`}
                className="flex items-baseline gap-2 text-sm font-semibold"
              >
                {t(`mrInbox.sections.${sec.id}`)}
                <span className="font-mono text-xs font-normal text-muted-foreground tabular-nums">
                  {sec.groups.reduce((n, g) => n + g.items.length, 0)}
                </span>
              </h2>
            )}
            <ul className="flex flex-col gap-2">
              {sec.groups.map((g) => (
                <MrGroupView key={g.id} g={g} search={location.search} />
              ))}
            </ul>
          </section>
        ))}
      </div>
      <Outlet />
    </div>
  );
}
