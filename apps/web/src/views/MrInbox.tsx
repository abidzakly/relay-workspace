import { useEffect, useMemo, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link, Outlet, useLocation, useSearchParams } from 'react-router';
import { INBOX_STATE_FILTERS, type InboxMr, type InboxStateFilter } from '@relay/shared';
import { AnimatePresence } from 'motion/react';
import {
  ChevronDown,
  MessageSquareWarning,
  Rows3,
  SlidersHorizontal,
  Sparkles,
  SquareKanban,
  Tag,
} from 'lucide-react';
import { AiInfo } from '@/components/AiInfo';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { NoIdentityNotice } from '@/components/MonthFilter';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { MrOrderDialog } from '@/mrInbox/MrOrderDialog';
import { approvalVerdict, type Verdict } from '@/mrInbox/approval';
import { mrJourney, type Journey, type JourneyStage } from '@/mrInbox/journey';
import { RelayTrack, stageOf } from '@/mrInbox/RelayTrack';
import { InboxColumns, InboxRow, mrKey } from '@/mrInbox/InboxRow';
import { InboxPulse } from '@/mrInbox/InboxPulse';
import { InboxLanes } from '@/mrInbox/InboxLanes';
import { LANES, laneOf, type Lane } from '@/mrInbox/lanes';
import { InboxZero } from '@/mrInbox/InboxZero';
import { KeysHint, ShortcutSheet, useInboxKeys } from '@/mrInbox/InboxKeys';
import { useInboxView, INBOX_VIEWS } from '@/mrInbox/viewMode';
import { describeError } from '@/lib/api';
import { useMrInbox, type InboxFilters } from '@/lib/mrApi';
import { cn } from '@/lib/utils';
import { groupByStack, type MrGroup } from '@/lib/mrStacks';
import { useMyUsernames } from '@/lib/settingsApi';
import { rememberStacks } from '@/lib/mrStackProgress';
import { ReadyForMrPanel } from '@/overview/ReadyForMrPanel';
import { PageTitle, SectionLabel } from '@/components/PageTitle';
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

/** What one list group needs to draw its MRs: their verdict and journey, the view, focus and peek. */
interface GroupCtx {
  search: string;
  verdicts: ReadonlyMap<InboxMr, Verdict>;
  journeys: ReadonlyMap<InboxMr, Journey>;
  focusKey: string | null;
  setFocusKey: (k: string) => void;
  peekKey: string | null;
  togglePeek: (k: string) => void;
  /** Row number per MR key (list order). */
  numbers: ReadonlyMap<string, number>;
  /** The stage picked on the relay track: rows elsewhere step back. */
  stage: JourneyStage | null;
}

function MrItem({ m, ctx, inStack }: { m: InboxMr; ctx: GroupCtx; inStack?: boolean }) {
  const key = mrKey(m);
  return (
    <InboxRow
      m={m}
      v={ctx.verdicts.get(m)!}
      journey={ctx.journeys.get(m)!}
      search={ctx.search}
      n={ctx.numbers.get(key) ?? 0}
      dimmed={ctx.stage !== null && stageOf(ctx.journeys.get(m)!) !== ctx.stage}
      focused={ctx.focusKey === key}
      peek={ctx.peekKey === key}
      onPeek={() => ctx.togglePeek(key)}
      onFocus={() => ctx.setFocusKey(key)}
      inStack={inStack}
    />
  );
}

/**
 * One list group. A stack is a tray of cards under a note: dependents on top, the parent (`#1`, the only
 * mergeable one) at the bottom. Merge is one at a time, parent first.
 */
function MrGroupView({ g, ctx }: { g: MrGroup; ctx: GroupCtx }) {
  const { t } = useTranslation();
  if (!g.stacked) return <MrItem m={g.items[0]!} ctx={ctx} />;
  return (
    <li className="grid gap-2 rounded-surface bg-muted/50 p-2">
      <p className="px-1 text-2xs text-muted-foreground">
        {t('mrInbox.stack.header', { count: g.items.length })}
      </p>
      <ol
        className="ml-1 grid gap-2 border-l-2 border-hairline pl-2"
        aria-label={t('mrInbox.stack.aria')}
      >
        {g.items.map((m) => (
          <MrItem key={mrKey(m)} m={m} ctx={ctx} inStack />
        ))}
      </ol>
    </li>
  );
}

const SECTIONS = ['yours', 'waiting', 'done'] as const;
const VIEW_ICON = { list: Rows3, lanes: SquareKanban } as const;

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
  const [ordering, setOrdering] = useState(false);
  const [view, setView] = useInboxView();
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [peekKey, setPeekKey] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [stage, setStage] = useState<JourneyStage | null>(null);
  const me = useMyUsernames().data;
  const q = useMrInbox(filters);
  // Merge order needs two open MRs in a repo; the server refuses fewer.
  const orderRepos = (q.data?.repos ?? []).filter((r) => r.openCount >= 2);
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
  // Verdict and journey per MR, computed once per inbox read (keyed by the item object).
  const { verdicts, journeys, lanes } = useMemo(() => {
    const verdicts = new Map<InboxMr, Verdict>();
    const journeys = new Map<InboxMr, Journey>();
    const lanes = new Map<InboxMr, Lane>();
    for (const m of q.data?.items ?? []) {
      const v = approvalVerdict(m, me ?? []);
      const j = mrJourney(m, v);
      verdicts.set(m, v);
      journeys.set(m, j);
      lanes.set(m, laneOf(m, v, j));
    }
    return { verdicts, journeys, lanes };
  }, [q.data, me]);
  const { items, tabItems, tabCounts, authors, labels } = useMemo(() => {
    const now = Date.now();
    const all = q.data?.items ?? [];
    const f = readLocalFilters(new URLSearchParams(paramsKey));
    const matching = all.filter((m) => matchesLocal(m, f, now, me ?? []));
    return {
      tabItems: all.filter((m) => inTab(m, f.tab)),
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
  }, [q.data, paramsKey, me]);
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
  // "Done" folds away when there is something still open above it.
  const doneFolded = !showDone && sections.length > 1;
  const visibleSections = useMemo(
    () => sections.filter((sec) => !(doneFolded && sec.id === 'done')),
    [sections, doneFolded],
  );
  const order = useMemo(
    () =>
      (view === 'lanes'
        ? LANES.flatMap((l) => items.filter((m) => lanes.get(m) === l))
        : visibleSections.flatMap((sec) => sec.groups.flatMap((g) => g.items))
      ).map(mrKey),
    [view, items, lanes, visibleSections],
  );
  const togglePeek = (k: string) => setPeekKey((p) => (p === k ? null : k));
  // The drawer is a nested route: keys stay off while it is open.
  const drawerOpen = location.pathname.replace(/\/$/, '') !== '/mrs';
  const keys = useInboxKeys({
    order,
    focusKey,
    setFocusKey,
    onPeek: togglePeek,
    blocked: drawerOpen || ordering,
  });
  const tabOpen = tabItems.filter((m) => m.state === 'opened' || m.state === 'locked');
  const inboxZero =
    !!q.data &&
    tabOpen.length > 0 &&
    !tabItems.some((m) => m.action.yours) &&
    !anyLocalFilter({ ...local, tab: 'mine' });
  const ctx: GroupCtx = {
    search: location.search,
    verdicts,
    journeys,
    focusKey,
    setFocusKey,
    peekKey,
    togglePeek,
    numbers: new Map(order.map((k, i) => [k, i + 1])),
    stage,
  };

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
      {q.data && (
        <RelayTrack
          items={tabItems}
          verdicts={verdicts}
          journeys={journeys}
          search={location.search}
          stage={stage}
          onStage={setStage}
        />
      )}
      {q.data && <InboxPulse items={tabItems} lanes={lanes} local={local} setLocal={setLocal} />}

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
          on={local.unresolved}
          onChange={(unresolved) => setLocal({ unresolved })}
          icon={<MessageSquareWarning aria-hidden />}
        >
          {t('mrInbox.filters.unresolved')}
        </Toggle>
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <Segmented
            label={t('mrInbox.view.label')}
            value={view}
            onChange={setView}
            options={INBOX_VIEWS.map((v) => {
              const Icon = VIEW_ICON[v];
              return {
                value: v,
                label: t(`mrInbox.view.${v}`),
                icon: <Icon aria-hidden className="size-3.5" />,
              };
            })}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={!orderRepos.length}
            title={orderRepos.length ? undefined : t('mrInbox.order.noneEligible')}
            onClick={() => setOrdering(true)}
          >
            <Sparkles aria-hidden /> {t('mrInbox.order.open')}
          </Button>
          <AiInfo feature="mr-order" className="self-center" />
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
      {inboxZero && <InboxZero />}
      {view === 'lanes' ? (
        q.data && (
          <InboxLanes
            items={items}
            verdicts={verdicts}
            journeys={journeys}
            lanes={lanes}
            search={location.search}
            focusKey={focusKey}
            setFocusKey={setFocusKey}
          />
        )
      ) : (
        <div className="grid gap-8">
          {items.length > 0 && <InboxColumns />}
          {visibleSections.map((sec, i) => (
            <section
              key={sec.id ?? 'all'}
              aria-labelledby={sec.id ? `inbox-section-${sec.id}` : undefined}
              className="grid gap-2"
            >
              {sec.id && (
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <SectionLabel n={i + 1}>
                    <span id={`inbox-section-${sec.id}`}>
                      {t(`mrInbox.sections.${sec.id}`)} ·{' '}
                      {sec.groups.reduce((n, g) => n + g.items.length, 0)}
                    </span>
                  </SectionLabel>
                  <p className="text-xs text-muted-foreground">
                    {t(`mrInbox.sectionsHint.${sec.id}`)}
                  </p>
                </div>
              )}
              <ul className="grid gap-2">
                <AnimatePresence mode="popLayout" initial={false}>
                  {sec.groups.map((g) => (
                    <MrGroupView key={g.id} g={g} ctx={ctx} />
                  ))}
                </AnimatePresence>
              </ul>
            </section>
          ))}
          {sections.length > 1 && sections.some((sec) => sec.id === 'done') && (
            <button
              type="button"
              aria-expanded={!doneFolded}
              onClick={() => setShowDone((o) => !o)}
              className="inline-flex items-center gap-1.5 justify-self-start rounded-control text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <ChevronDown
                aria-hidden
                className={cn('size-3.5 transition-transform', !doneFolded && 'rotate-180')}
              />
              {doneFolded
                ? t('mrInbox.showDone', {
                    count: sections
                      .find((sec) => sec.id === 'done')!
                      .groups.reduce((n, g) => n + g.items.length, 0),
                  })
                : t('mrInbox.hideDone')}
            </button>
          )}
        </div>
      )}
      {q.data && items.length > 0 && <KeysHint onOpen={() => keys.setHelp(true)} />}
      <ShortcutSheet open={keys.help} onOpenChange={keys.setHelp} />
      {ordering && (
        <MrOrderDialog
          open
          onOpenChange={setOrdering}
          repos={orderRepos}
          initialRepo={orderRepos.some((r) => r.id === filters.repo) ? filters.repo : ''}
        />
      )}
      <Outlet />
    </div>
  );
}
