import { Trans, useTranslation } from 'react-i18next';
import type { InboxMr } from '@relay/shared';
import type { LocalFilters } from '@/lib/mrInboxFilters';
import { cn } from '@/lib/utils';
import type { Lane, OpenLane } from './lanes';

const STATS = ['needsYou', 'blocked', 'awaiting', 'ready'] as const satisfies readonly OpenLane[];
const MARK: Record<(typeof STATS)[number], string> = {
  needsYou: 'bg-warning',
  blocked: 'bg-destructive',
  awaiting: 'bg-foreground/40',
  ready: 'bg-success',
};

/** The small diamond the cover uses as a tone mark. */
export function Mark({ className }: { className?: string }) {
  return <span aria-hidden className={cn('inline-block size-2 shrink-0 rotate-45', className)} />;
}

/**
 * "Inside this edition": four headlines over the current tab, in the cover's voice (big mono count, a line with a serif
 * accent, the first MR as its preview). The same lanes as the board; each one is a filter.
 */
export function InboxPulse({
  items,
  lanes,
  local,
  setLocal,
}: {
  items: readonly InboxMr[];
  lanes: ReadonlyMap<InboxMr, Lane>;
  local: LocalFilters;
  setLocal: (f: Partial<LocalFilters>) => void;
}) {
  const { t } = useTranslation();
  const total = STATS.reduce((n, s) => n + items.filter((m) => lanes.get(m) === s).length, 0);
  return (
    <section aria-labelledby="ibx-inside" className="grid gap-0">
      <p className="flex items-baseline justify-between border-b-[3px] border-foreground pb-1">
        <span id="ibx-inside" className="type-micro">
          {t('mrInbox.inside.title')}
        </span>
        <span className="font-mono text-xs tabular-nums">{String(total).padStart(2, '0')}</span>
      </p>
      <ul className="mt-2 grid overflow-hidden rounded-surface border border-hairline bg-card shadow-rest sm:grid-cols-2 lg:grid-cols-4">
        {STATS.map((s, i) => {
          const list = items.filter((m) => lanes.get(m) === s);
          // "Needs you" is the existing `me=1` filter; the others filter by lane.
          const on = s === 'needsYou' ? local.needsMe : local.lane === s;
          const toggle = () =>
            s === 'needsYou'
              ? setLocal({ needsMe: !on, lane: '' })
              : setLocal({ lane: on ? '' : s, needsMe: false });
          return (
            <li
              key={s}
              className={cn(
                'border-b border-hairline last:border-b-0 sm:[&:nth-last-child(-n+2)]:border-b-0',
                i > 0 && 'lg:border-l',
                i % 2 === 1 && 'sm:border-l lg:border-l',
              )}
            >
              <button
                type="button"
                aria-pressed={on}
                onClick={toggle}
                title={on ? t('mrInbox.pulse.activeFilter') : t(`mrInbox.lanes.hint.${s}`)}
                className={cn(
                  'group relative grid h-full w-full content-start gap-1 px-3 py-3 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:bg-accent/60',
                  on && 'bg-accent',
                  list.length === 0 && !on && 'opacity-50',
                )}
              >
                <span className="flex items-baseline gap-3">
                  <span className="font-mono text-4xl leading-none tabular-nums">
                    {String(list.length).padStart(2, '0')}
                  </span>
                  <span className="flex-1 text-lg leading-tight font-semibold tracking-[-0.02em]">
                    <Trans
                      i18nKey={`mrInbox.inside.${s}`}
                      components={[<span key="a" className="type-accent font-normal" />]}
                    />
                  </span>
                  <Mark className={MARK[s]} />
                </span>
                <span className="flex min-h-4 items-center gap-1 pl-0.5 text-xs text-muted-foreground">
                  {list[0] ? (
                    <span className="line-clamp-1 break-all">
                      !{list[0].iid} {list[0].title}
                    </span>
                  ) : (
                    <span>{t(`mrInbox.lanes.hint.${s}`)}</span>
                  )}
                </span>
                <span
                  aria-hidden
                  className={cn(
                    'absolute inset-x-3 bottom-0 h-[3px] origin-left bg-foreground transition-transform duration-300',
                    on ? 'scale-x-100' : 'scale-x-0 group-hover:scale-x-25',
                  )}
                />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
