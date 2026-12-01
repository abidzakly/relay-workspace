import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';
import { motion } from 'motion/react';
import { ArrowUp, Search, X } from 'lucide-react';
import { PageTitle } from '@/components/PageTitle';
import { LATEST_VERSION, releases, type AreaId, type Release } from '@/changelog/releases';
import {
  ReleaseSheet,
  formatDay,
  isFiltering,
  itemMatches,
  type SheetFilter,
} from '@/changelog/ReleaseSheet';
import { useWhatsNew } from '@/changelog/useWhatsNew';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { APP_VERSION } from '@/lib/version';
import { useUiStore } from '@/store/ui';
import { useReducedMotion } from '@/workspace/useMedia';

/** The element that scrolls the page: the window in the classic layout, the scene frame's `main` otherwise. */
function scrollParent(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY)) return p;
  }
  return document.scrollingElement as HTMLElement;
}

function viewport(scroller: HTMLElement): { top: number; height: number } {
  if (scroller === document.scrollingElement) return { top: 0, height: window.innerHeight };
  const r = scroller.getBoundingClientRect();
  return { top: r.top, height: scroller.clientHeight };
}

/** The fixed areas present in these releases, the busiest first, with how many notes each holds. */
function areasOf(list: Release[]): { id: AreaId; count: number }[] {
  const counts = new Map<AreaId, number>();
  for (const r of list)
    for (const s of r.sections)
      if (s.area && s.items.length) counts.set(s.area, (counts.get(s.area) ?? 0) + s.items.length);
  return [...counts.entries()]
    .map(([id, count]) => ({ id, count }))
    .sort((a, b) => b.count - a.count);
}

/** Paint the search matches with the CSS Custom Highlight API: no DOM changes, so React keeps its tree. */
function useMatchHighlight(root: HTMLElement | null, query: string) {
  useEffect(() => {
    const registry = typeof CSS !== 'undefined' ? CSS.highlights : undefined;
    if (!registry || typeof Highlight === 'undefined') return;
    if (!root || !query) {
      registry.delete('cl-match');
      return;
    }
    const ranges: Range[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.textContent?.toLowerCase() ?? '';
      for (let i = text.indexOf(query); i !== -1; i = text.indexOf(query, i + query.length)) {
        const r = new Range();
        r.setStart(n, i);
        r.setEnd(n, i + query.length);
        ranges.push(r);
      }
    }
    registry.set('cl-match', new Highlight(...ranges));
    return () => {
      registry.delete('cl-match');
    };
  });
}

/**
 * The changelog: every release as a printed sheet in a pile, newest on top. Each sheet sticks once its bottom reaches
 * the bottom of the view, and the next one slides over it while the covered sheet steps back. A spine lists every
 * version; search and area chips filter the notes across all of them (the pile lies flat while filtering).
 */
export function Changelog() {
  const { t } = useTranslation();
  const lang = useUiStore((s) => s.lang);
  const reduced = useReducedMotion();
  const { hash } = useLocation();
  const list = useMemo(() => releases(lang), [lang]);
  const { unseen, markSeen } = useWhatsNew();
  // Keep the "new for you" marks for this visit; the release counts as read when the page is left.
  const [newOnVisit] = useState(() => new Set(unseen));
  const markSeenRef = useRef(markSeen);
  markSeenRef.current = markSeen;
  useEffect(() => () => markSeenRef.current(), []);

  const [query, setQuery] = useState('');
  const [area, setArea] = useState<AreaId | null>(null);
  const [fixesOnly, setFixesOnly] = useState(false);
  const filter: SheetFilter = useMemo(
    () => ({ query: query.trim().toLowerCase(), area, fixesOnly }),
    [query, area, fixesOnly],
  );
  const fixCount = useMemo(() => list.reduce((n, r) => n + r.counts.fix, 0), [list]);
  const filtering = isFiltering(filter);
  const areas = useMemo(() => areasOf(list), [list]);
  const matchCount = useMemo(
    () =>
      list.reduce(
        (n, r) =>
          n +
          r.sections.reduce(
            (m, s) => m + s.items.filter((it) => itemMatches(filter, s, it)).length,
            0,
          ),
        0,
      ),
    [list, filter],
  );
  const shown = filtering
    ? list.filter((r) => r.sections.some((s) => s.items.some((it) => itemMatches(filter, s, it))))
    : list;

  const [pile, setPile] = useState<HTMLOListElement | null>(null);
  const spineRef = useRef<HTMLDivElement | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const [active, setActive] = useState(0);
  const scrollerRef = useRef<HTMLElement | null>(null);

  useMatchHighlight(pile, filter.query);

  // Measure every sheet so a tall one scrolls through before it sticks, and track the pile on scroll.
  useLayoutEffect(() => {
    if (!pile) return;
    const scroller = scrollParent(pile);
    scrollerRef.current = scroller;
    const target: HTMLElement | Window = scroller === document.scrollingElement ? window : scroller;
    const sheets = () => [...pile.querySelectorAll<HTMLElement>('[data-sheet]')];

    let frame = 0;
    const update = () => {
      frame = 0;
      const view = viewport(scroller);
      pile.style.setProperty('--view-h', `${view.height}px`);
      const els = sheets();
      let current = 0;
      els.forEach((el, i) => {
        const top = el.getBoundingClientRect().top - view.top;
        if (top <= view.height * 0.4) current = i;
        const next = els[i + 1];
        let cover = 0;
        if (next && !filtering) {
          const nextTop = next.getBoundingClientRect().top - view.top;
          // 0 as the next sheet enters at the bottom, 1 once it has climbed most of the view.
          cover = Math.min(1, Math.max(0, (view.height - nextTop) / (view.height * 0.85)));
        }
        el.style.setProperty('--cover', cover.toFixed(3));
      });
      setActive(current);
      const r = pile.getBoundingClientRect();
      const progress = Math.min(
        1,
        Math.max(0, (view.top - r.top) / Math.max(1, r.height - view.height)),
      );
      spineRef.current?.style.setProperty('--progress', progress.toFixed(4));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        const li = (e.target as HTMLElement).closest<HTMLElement>('[data-sheet]');
        li?.style.setProperty('--h', `${(e.target as HTMLElement).offsetHeight}px`);
      }
      schedule();
    });
    for (const li of sheets()) {
      const sheet = li.querySelector<HTMLElement>('[data-sheet-body]');
      if (sheet) ro.observe(sheet);
    }
    update();
    target.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      ro.disconnect();
      if (frame) cancelAnimationFrame(frame);
      target.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [pile, shown.length, filtering, lang]);

  const goTo = useCallback(
    (version: string, behavior: ScrollBehavior = reduced ? 'auto' : 'smooth') => {
      const anchor = document.getElementById(version);
      const scroller = scrollerRef.current;
      if (!anchor || !scroller) return;
      const view = viewport(scroller);
      const strip = stripRef.current?.offsetHeight ?? 0;
      scroller.scrollBy({
        top: anchor.getBoundingClientRect().top - view.top - strip - 16,
        behavior,
      });
      history.replaceState(null, '', `#${version}`);
    },
    [reduced],
  );

  // `/changelog#v0.6.0` opens on that sheet.
  useEffect(() => {
    const v = decodeURIComponent(hash.slice(1));
    if (!v || !pile) return;
    const id = requestAnimationFrame(() => goTo(v, 'auto'));
    return () => cancelAnimationFrame(id);
    // Only on arrival and when the hash itself changes.
  }, [hash, pile]);

  // Keep the phone strip's active version in view.
  useEffect(() => {
    const strip = stripRef.current;
    const btn = strip?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    if (!strip || !btn) return;
    strip.scrollTo({
      left: btn.offsetLeft - strip.clientWidth / 2 + btn.offsetWidth / 2,
      behavior: reduced ? 'auto' : 'smooth',
    });
  }, [active, reduced]);

  const first = list.at(-1);
  const current = list[0];
  const activeVersion = shown[active]?.version;

  const spineItems = shown.map((r, i) => ({
    release: r,
    index: i,
    isCurrent: r.version === LATEST_VERSION,
    isNew: newOnVisit.has(r.version),
  }));

  return (
    <div className="changelog mx-auto w-full max-w-6xl">
      <PageTitle accent={t('changelog.accent')}>{t('changelog.title')}</PageTitle>

      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 type-micro text-muted-foreground">
        <span
          className="text-foreground"
          title={t('changelog.buildDetail', { build: APP_VERSION })}
        >
          {t('changelog.running', { version: current?.version ?? APP_VERSION })}
        </span>
        {first ? (
          <span>
            {t('changelog.releases', { count: list.length, date: formatDay(first.date, lang) })}
          </span>
        ) : null}
        {newOnVisit.size ? (
          <span className="inline-flex items-center gap-1.5 text-emphasis">
            <span aria-hidden className="size-1.5 rounded-full bg-emphasis" />
            {t('changelog.newForYou', { count: newOnVisit.size })}
          </span>
        ) : (
          <span>{t('changelog.allRead')}</span>
        )}
      </p>

      <div className="mt-8 flex flex-col gap-4 md:flex-row md:items-start md:gap-6">
        <label className="relative flex w-full items-center md:max-w-xs">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-3 size-4 text-muted-foreground"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setQuery('');
            }}
            placeholder={t('changelog.search')}
            aria-label={t('changelog.search')}
            className="h-10 w-full rounded-control border border-input bg-card pr-9 pl-9 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-foreground [&::-webkit-search-cancel-button]:hidden"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={t('changelog.clearSearch')}
              title={t('changelog.clearSearch')}
              className="absolute right-2 grid size-6 place-items-center rounded-control text-muted-foreground hover:text-foreground"
            >
              <X aria-hidden className="size-3.5" />
            </button>
          ) : null}
        </label>
        <div
          role="group"
          aria-label={t('changelog.areas')}
          className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0 md:pb-0"
        >
          <AreaChip
            pressed={area === null && !fixesOnly}
            onClick={() => {
              setArea(null);
              setFixesOnly(false);
            }}
          >
            {t('changelog.allAreas')}
          </AreaChip>
          {areas.map((a) => (
            <AreaChip
              key={a.id}
              pressed={area === a.id}
              onClick={() => setArea(area === a.id ? null : a.id)}
              count={a.count}
            >
              {t(`changelog.area.${a.id}` as const)}
            </AreaChip>
          ))}
          {fixCount ? (
            <>
              <span aria-hidden className="mx-1 w-px shrink-0 self-stretch bg-border" />
              <AreaChip
                pressed={fixesOnly}
                onClick={() => setFixesOnly((v) => !v)}
                count={fixCount}
              >
                {t('changelog.fixesOnly')}
              </AreaChip>
            </>
          ) : null}
        </div>
      </div>
      {filtering ? (
        <p className="mt-3 type-micro text-muted-foreground" aria-live="polite">
          {t('changelog.matches', { count: matchCount })}
        </p>
      ) : null}

      {/* Phones: the spine becomes a strip of versions over the pile. */}
      <div
        ref={stripRef}
        className="sticky top-0 z-20 -mx-4 mt-6 flex gap-1 overflow-x-auto border-b border-hairline bg-background px-4 py-2 shadow-[0_-2rem_0_0_var(--background)] [scrollbar-width:none] md:hidden"
      >
        {spineItems.map(({ release, index, isCurrent, isNew }) => (
          <button
            key={release.version}
            type="button"
            data-index={index}
            onClick={() => goTo(release.version)}
            aria-label={t('changelog.jump', { version: release.version })}
            aria-current={index === active ? 'true' : undefined}
            className={cn(
              'relative shrink-0 rounded-full px-3 py-1.5 font-mono text-xs tabular-nums transition-colors',
              index === active
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground',
              isCurrent && index !== active && 'text-foreground',
            )}
          >
            {release.version}
            {isNew ? (
              <span
                aria-hidden
                className="absolute top-1 right-1 size-1.5 rounded-full bg-emphasis"
              />
            ) : null}
          </button>
        ))}
      </div>

      <div className="mt-6 grid gap-10 md:mt-10 md:grid-cols-[minmax(0,1fr)_10.5rem] lg:gap-14">
        {shown.length === 0 ? (
          <div className="rounded-sheet border border-dashed border-border px-6 py-16 text-center">
            <p className="type-accent text-2xl">
              {filter.query
                ? t('changelog.noMatch', { query: query.trim() })
                : t('changelog.noMatchArea')}
            </p>
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setArea(null);
                setFixesOnly(false);
              }}
              className="mt-4 type-micro underline underline-offset-4 hover:text-muted-foreground"
            >
              {t('changelog.reset')}
            </button>
          </div>
        ) : (
          <ol ref={setPile} className="cl-pile" data-flat={filtering || undefined}>
            {shown.map((r, i) => [
              // The scroll target stays in the flow: the sheet itself may be stuck somewhere else.
              <li key={`${r.version}:anchor`} id={r.version} aria-hidden className="cl-anchor" />,
              <li
                key={r.version}
                data-sheet
                style={{ '--i': Math.min(i, 4) } as React.CSSProperties}
                className="cl-sheet"
              >
                {/* The sheets still beneath this one, peeking above its top edge (up to two). */}
                {!filtering && i < shown.length - 1 ? (
                  <span aria-hidden className="cl-under cl-under-1" />
                ) : null}
                {!filtering && i < shown.length - 2 ? (
                  <span aria-hidden className="cl-under cl-under-2" />
                ) : null}
                <motion.article
                  data-sheet-body
                  aria-labelledby={`${r.version}-title`}
                  initial={i === 0 && !reduced ? { opacity: 0, y: 28, rotate: -0.6 } : false}
                  animate={{ opacity: 1, y: 0, rotate: 0 }}
                  transition={SPRING.settle}
                  className={cn('cl-paper', newOnVisit.has(r.version) && 'cl-paper-new')}
                >
                  <span id={`${r.version}-title`} className="sr-only">
                    {r.version} {r.headline}
                  </span>
                  <ReleaseSheet
                    release={r}
                    previous={list[list.indexOf(r) + 1] ?? null}
                    index={list.indexOf(r)}
                    total={list.length}
                    lang={lang}
                    isCurrent={r.version === LATEST_VERSION}
                    isNew={newOnVisit.has(r.version)}
                    filter={filter}
                  />
                </motion.article>
              </li>,
            ])}
            <li className="cl-end">
              <p className="mx-auto max-w-[36ch] type-accent text-2xl leading-tight text-balance">
                {t('changelog.end')}
              </p>
              {current ? (
                <button
                  type="button"
                  onClick={() => goTo(current.version)}
                  className="arrow-link mt-5 type-micro hover:text-muted-foreground"
                >
                  <ArrowUp aria-hidden className="size-3.5" />
                  {t('changelog.backToTop')}
                </button>
              ) : null}
            </li>
          </ol>
        )}

        <nav aria-label={t('changelog.spine')} className="hidden md:block">
          <div ref={spineRef} className="cl-spine sticky top-10">
            <p className="mb-3 type-micro text-muted-foreground">{t('changelog.spine')}</p>
            <ol className="relative">
              <span aria-hidden className="cl-spine-rail" />
              {spineItems.map(({ release, index, isCurrent, isNew }) => (
                <li key={release.version}>
                  <button
                    type="button"
                    onClick={() => goTo(release.version)}
                    aria-current={index === active ? 'true' : undefined}
                    aria-label={t('changelog.jump', { version: release.version })}
                    className={cn(
                      'group grid w-full grid-cols-[0.75rem_1fr] items-baseline gap-x-3 py-1.5 text-left transition-colors',
                      release.version === activeVersion
                        ? 'text-foreground'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        'relative z-[1] mx-auto size-2 self-center rounded-full border transition-transform duration-300',
                        isCurrent
                          ? 'border-foreground bg-foreground'
                          : isNew
                            ? 'border-emphasis bg-emphasis'
                            : 'border-muted-foreground bg-background',
                        index === active ? 'scale-150' : 'group-hover:scale-125',
                      )}
                    />
                    <span className="flex min-w-0 flex-col">
                      <span className="font-mono text-[0.8125rem] tabular-nums">
                        {release.version}
                      </span>
                      <span className="truncate text-[0.6875rem] text-muted-foreground">
                        {formatDay(release.date, lang)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        </nav>
      </div>
    </div>
  );
}

function AreaChip({
  pressed,
  onClick,
  count,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  count?: number;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs whitespace-nowrap transition-colors',
        pressed
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border text-foreground hover:border-foreground',
      )}
    >
      {children}
      {count !== undefined ? (
        <span className={cn('tabular-nums', pressed ? 'opacity-70' : 'text-muted-foreground')}>
          {count}
        </span>
      ) : null}
    </button>
  );
}
