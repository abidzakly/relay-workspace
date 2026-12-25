import { motion } from 'motion/react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AGENT_LABELS } from '@relay/shared';
import {
  AgentSeal,
  Countdown,
  HUE_INK,
  shortDuration,
  useClock,
} from '@/components/agent/agentLook';
import type { AccountRow } from '@/components/agent/useAccountBoard';
import { Segmented } from '@/settings/aiTierParts';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';

/**
 * When does each pass come back? A tide chart of the next 24 hours (or 7 days): one lane per pass, a hatched bar from
 * now to its reset with the time pinned at the end, and a red "now" needle that moves. A pass that answers shows a
 * clear lane with its next window reset as a faint tick. Hover or focus a bar for the exact time and where it came from.
 */
export function RecoveryTimeline({ rows, now }: { rows: AccountRow[]; now: number }) {
  const { t } = useTranslation();
  const clock = useClock();
  const reduced = useReducedMotion();
  const [span, setSpan] = useState<'24h' | '7d'>(() =>
    rows.some((r) => r.restUntil && r.restUntil - Date.now() > 24 * 3600_000) ? '7d' : '24h',
  );
  const spanMs = span === '24h' ? 24 * 3600_000 : 7 * 24 * 3600_000;
  const shown = rows.filter((r) => !r.disabled);
  const resting = shown.filter((r) => r.restUntil).sort((a, b) => a.restUntil! - b.restUntil!);
  const pct = (at: number) => `${Math.min(100, Math.max(0, ((at - now) / spanMs) * 100))}%`;
  const ticks = span === '24h' ? [0, 6, 12, 18, 24] : [0, 1, 2, 3, 4, 5, 6, 7];
  const tickAt = (i: number) => now + (span === '24h' ? i * 3600_000 : i * 24 * 3600_000);

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">
            {t('accounts.timeline.lead')}{' '}
            <span className="type-accent text-lg">{t('accounts.timeline.accent')}</span>
          </p>
          <p className="text-xs text-muted-foreground">
            {resting.length === 0
              ? t('accounts.timeline.allClear')
              : t('accounts.timeline.next', {
                  label: `${AGENT_LABELS[resting[0]!.kind]} · ${resting[0]!.label}`,
                  time: shortDuration(resting[0]!.restUntil! - now),
                })}
          </p>
        </div>
        <Segmented
          label={t('accounts.timeline.span')}
          value={span}
          options={[
            { value: '24h', label: t('accounts.timeline.day') },
            { value: '7d', label: t('accounts.timeline.week') },
          ]}
          onChange={setSpan}
        />
      </div>

      <div className="relative overflow-hidden rounded-surface border border-hairline bg-card/60 p-3 pl-0">
        {/* Hour or day ruler */}
        <div className="relative ml-36 h-5 text-2xs text-muted-foreground tabular-nums">
          {ticks.map((i) => (
            <span
              key={i}
              className="absolute -translate-x-1/2 whitespace-nowrap first:translate-x-0 last:-translate-x-full"
              style={{ left: pct(tickAt(i)) }}
            >
              {i === 0
                ? t('accounts.timeline.now')
                : span === '24h'
                  ? clock(tickAt(i), now).replace(/^\w+ /, '')
                  : new Date(tickAt(i)).toLocaleDateString(undefined, { weekday: 'short' })}
            </span>
          ))}
        </div>
        <ul className="relative grid gap-1.5">
          {/* The now needle runs down every lane. */}
          <span
            aria-hidden
            className="acct-needle absolute top-0 bottom-0 left-36 z-10 w-0.5 rounded-full"
          />
          {shown.map((r, i) => {
            const nextWindow = (r.usage?.probe.windows ?? [])
              .map((w) => (w.resetsAt ? Date.parse(w.resetsAt) : NaN))
              .filter((x) => Number.isFinite(x) && x > now)
              .sort((a, b) => a - b)[0];
            return (
              <li key={r.id} className="flex items-center gap-0">
                <div className="flex w-36 shrink-0 items-center gap-2 px-3">
                  <AgentSeal kind={r.kind} hue={r.hue} size="sm" />
                  <span className="min-w-0 truncate text-xs" style={{ color: HUE_INK[r.hue] }}>
                    <span className="text-muted-foreground">{AGENT_LABELS[r.kind]} · </span>
                    {r.label}
                  </span>
                </div>
                <div className="acct-lane relative h-7 flex-1 rounded-control">
                  {r.restUntil ? (
                    <>
                      <motion.div
                        tabIndex={0}
                        initial={reduced ? false : { scaleX: 0 }}
                        animate={{ scaleX: 1 }}
                        transition={{ ...SPRING.settle, delay: reduced ? 0 : i * 0.06 }}
                        style={{ width: pct(r.restUntil), transformOrigin: 'left' }}
                        className="acct-rest-bar absolute inset-y-1 left-0 min-w-1.5 rounded-control outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        title={`${new Date(r.restUntil).toLocaleString()} · ${t(`accounts.source.${r.runtime.limitSource ?? r.usage?.source ?? 'estimate'}` as const)}`}
                      />
                      {/* The reset time pinned at the bar's end: inside a long bar, past the end of a short one. */}
                      <span
                        className={cn(
                          'pointer-events-none absolute top-1/2 -translate-y-1/2 rounded-full bg-background/90 px-1.5 text-2xs font-medium whitespace-nowrap text-warning shadow-rest',
                          (r.restUntil - now) / spanMs > 0.25
                            ? '-translate-x-[calc(100%+4px)]'
                            : 'translate-x-1.5',
                        )}
                        style={{ left: pct(r.restUntil) }}
                      >
                        {clock(r.restUntil, now)}
                      </span>
                    </>
                  ) : (
                    <>
                      <span
                        className={cn(
                          'absolute inset-y-2.5 left-0 rounded-full',
                          r.runtime.state === 'signed_out' ? 'bg-foreground/10' : 'bg-success/25',
                        )}
                        style={{ width: '100%' }}
                      />
                      {nextWindow && nextWindow - now < spanMs && (
                        <span
                          aria-hidden
                          className="absolute inset-y-1 w-px bg-foreground/30"
                          style={{ left: pct(nextWindow) }}
                          title={t('accounts.timeline.windowReset', {
                            clock: clock(nextWindow, now),
                          })}
                        />
                      )}
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      {resting.length > 0 && (
        <ol className="flex flex-wrap gap-2">
          {resting.map((r) => (
            <li
              key={r.id}
              className="inline-flex items-center gap-1.5 rounded-full border border-warning/40 bg-warning/10 px-2.5 py-1 text-xs"
            >
              <AgentSeal kind={r.kind} hue={r.hue} size="sm" />
              <span className="font-medium">{r.label}</span>
              <Countdown until={r.restUntil!} now={now} className="text-warning" />
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
