import { useEffect, useRef } from 'react';
import { CardSkin } from './CardSkin';
import { cardSkin } from './skin';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import type { InboxMr } from '@relay/shared';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';
import type { Verdict } from './approval';
import { ApprovalCell } from './ApprovalVerdict';
import { mrKey } from './InboxRow';
import type { Journey } from './journey';
import { useStopText } from './JourneyTrack';
import { LANES, type Lane } from './lanes';

function LaneCard({
  m,
  v,
  j,
  search,
  focused,
  onFocus,
}: {
  m: InboxMr;
  v: Verdict;
  j: Journey;
  search: string;
  focused: boolean;
  onFocus: () => void;
}) {
  const why = useStopText();
  const reduced = useReducedMotion();
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [focused]);
  const age = m.timing.openFor;
  const skin = cardSkin(m, v, j);
  return (
    <motion.li
      ref={ref}
      layout={reduced ? false : true}
      layoutId={reduced ? undefined : mrKey(m)}
      initial={reduced ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={SPRING.settle}
      onFocus={onFocus}
      data-mr={mrKey(m)}
      data-focused={focused ? '' : undefined}
      className={cn(
        'relative overflow-hidden rounded-control border border-hairline bg-card transition-colors hover:border-border data-[focused]:border-foreground',
        skin.draft && 'border-dashed',
      )}
    >
      <CardSkin skin={skin} seed={mrKey(m)} compact />
      <Link
        to={{ pathname: `/mrs/${m.repoId}/${m.iid}`, search }}
        data-open
        className="relative grid gap-1.5 p-3 focus-visible:outline-none"
      >
        <span className="flex items-center justify-between gap-2 font-mono text-2xs text-muted-foreground">
          <span className="truncate text-foreground">
            {m.repoName} !{m.iid}
          </span>
          {age && (
            <span
              className={cn(
                'shrink-0 tabular-nums',
                age.level === 'red' && 'font-semibold text-destructive',
                age.level === 'amber' && 'font-semibold text-warning',
              )}
            >
              {age.label}
            </span>
          )}
        </span>
        <span className="line-clamp-3 text-sm leading-snug font-semibold tracking-tight [overflow-wrap:anywhere]">
          {m.title}
        </span>
        {j.blocker && <span className="text-xs text-destructive">{why(j.blocker)}</span>}
        <span className="pt-0.5">
          <ApprovalCell m={m} v={v} />
        </span>
      </Link>
    </motion.li>
  );
}

/**
 * Read-only board, one column per thing an MR waits for (the same lanes as the pulse numbers). Columns wrap to fit;
 * cards glide between them as the inbox changes. Click opens the drawer.
 */
export function InboxLanes({
  items,
  verdicts,
  journeys,
  lanes,
  search,
  focusKey,
  setFocusKey,
}: {
  items: readonly InboxMr[];
  verdicts: ReadonlyMap<InboxMr, Verdict>;
  journeys: ReadonlyMap<InboxMr, Journey>;
  lanes: ReadonlyMap<InboxMr, Lane>;
  search: string;
  focusKey: string | null;
  setFocusKey: (k: string) => void;
}) {
  const { t } = useTranslation();
  const shown = LANES.filter((l) => l !== 'done' || items.some((m) => lanes.get(m) === 'done'));
  return (
    <LayoutGroup>
      <div
        role="region"
        aria-label={t('mrInbox.lanes.aria')}
        className="grid grid-cols-[repeat(auto-fill,minmax(12.5rem,1fr))] gap-x-4 gap-y-6"
      >
        {shown.map((lane, i) => {
          const list = items.filter((m) => lanes.get(m) === lane);
          return (
            <section
              key={lane}
              aria-labelledby={`ibx-lane-${lane}`}
              className="grid content-start gap-2 rounded-surface bg-muted/50 p-2"
            >
              <header className="grid gap-0.5 border-t border-foreground pt-2">
                <p id={`ibx-lane-${lane}`} className="type-micro flex justify-between gap-2">
                  <span>
                    <span className="mr-1">({String(i + 1).padStart(2, '0')})</span>
                    {t(`mrInbox.lanes.${lane}`)}
                  </span>
                  <span className="font-mono tabular-nums">{list.length}</span>
                </p>
                <p className="text-2xs text-muted-foreground">{t(`mrInbox.lanes.hint.${lane}`)}</p>
              </header>
              <ul className="grid gap-2">
                <AnimatePresence mode="popLayout" initial={false}>
                  {list.map((m) => (
                    <LaneCard
                      key={mrKey(m)}
                      m={m}
                      v={verdicts.get(m)!}
                      j={journeys.get(m)!}
                      search={search}
                      focused={focusKey === mrKey(m)}
                      onFocus={() => setFocusKey(mrKey(m))}
                    />
                  ))}
                </AnimatePresence>
                {list.length === 0 && (
                  <li className="py-3 text-xs text-muted-foreground">{t('mrInbox.lanes.empty')}</li>
                )}
              </ul>
            </section>
          );
        })}
      </div>
    </LayoutGroup>
  );
}
