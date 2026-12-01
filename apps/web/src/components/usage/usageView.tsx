import { useEffect, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDuration, type UsageWindow } from '@relay/shared';
import { cn } from '@/lib/utils';

/**
 * Drawing pieces of the usage view. Every meter shows what is LEFT (a fuel gauge), and carries a tick for how much of
 * the window's time has gone: fuel below the tick means the plan is being spent faster than the window passes.
 */

const MIN = 60_000;
const WINDOW_MS: Record<string, number> = {
  '5h': 5 * 60 * MIN,
  weekly: 7 * 24 * 60 * MIN,
  weekly_opus: 7 * 24 * 60 * MIN,
  weekly_sonnet: 7 * 24 * 60 * MIN,
  monthly: 30 * 24 * 60 * MIN,
};

const windowMs = (id: string): number | null =>
  WINDOW_MS[id] ?? (/^m\d+$/.test(id) ? Number(id.slice(1)) * MIN : null);

/** 0–1 share of the window's time already gone; null when the reset time or length is unknown. */
export function elapsedShare(w: UsageWindow, now: number): number | null {
  const len = windowMs(w.id);
  if (!len || !w.resetsAt) return null;
  const left = Date.parse(w.resetsAt) - now;
  if (!Number.isFinite(left)) return null;
  return Math.min(1, Math.max(0, 1 - left / len));
}

export const leftPct = (w: UsageWindow) => Math.round(100 - w.usedPct);

/** Spent faster than time passes, by a margin that is not noise. */
export const aheadOfPace = (w: UsageWindow, now: number) => {
  const e = elapsedShare(w, now);
  return e !== null && w.usedPct / 100 > e + 0.1;
};

/** Ink while there is room; the warning hue from 70 % spent; the destructive hue from 90 %. */
export function toneVar(usedPct: number): string {
  if (usedPct >= 90) return 'var(--destructive)';
  if (usedPct >= 70) return 'var(--warning)';
  return 'var(--foreground)';
}

export function useWindowLabel() {
  const { t } = useTranslation();
  return (id: string) =>
    id === '5h' ||
    id === 'weekly' ||
    id === 'weekly_opus' ||
    id === 'weekly_sonnet' ||
    id === 'monthly'
      ? t(`usage.window.${id}` as const)
      : t('usage.window.custom', { time: formatDuration((windowMs(id) ?? 0) as number) });
}

/** Starts at 0 and settles on `value` after mount, so a meter fills in when it appears (CSS skips it under reduced motion). */
function useSettled(value: number): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => setV(value));
    return () => cancelAnimationFrame(id);
  }, [value]);
  return v;
}

const SETTLE: CSSProperties = { transitionTimingFunction: 'var(--ease-settle)' };

/**
 * The hero gauge for an engine's tightest window: a 300° arc (open at the bottom, like a fuel dial) that drains as
 * the plan is spent, the left percentage in the middle, and the time-gone tick on the arc.
 */
export function UsageDial({
  window: w,
  now,
  label,
  size = 168,
}: {
  window: UsageWindow;
  now: number;
  label: string;
  size?: number;
}) {
  const { t } = useTranslation();
  const r = 42;
  const sweep = 300;
  const arc = (2 * Math.PI * r * sweep) / 360;
  const left = leftPct(w);
  const shown = useSettled(left);
  const tone = toneVar(w.usedPct);
  const elapsed = elapsedShare(w, now);
  // The fuel drains from the end of the arc back toward its start, so the tick reads as "time has reached here".
  const tickAngle = elapsed === null ? null : 120 + sweep * (1 - elapsed);
  const tick =
    tickAngle === null
      ? null
      : {
          x1: 50 + (r - 7) * Math.cos((tickAngle * Math.PI) / 180),
          y1: 50 + (r - 7) * Math.sin((tickAngle * Math.PI) / 180),
          x2: 50 + (r + 7) * Math.cos((tickAngle * Math.PI) / 180),
          y2: 50 + (r + 7) * Math.sin((tickAngle * Math.PI) / 180),
        };
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={left}
      aria-valuetext={t('usage.left', { pct: left })}
      className="relative grid shrink-0 place-items-center"
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 100 100" className="absolute inset-0 size-full" aria-hidden>
        <g transform="rotate(120 50 50)">
          <circle
            cx="50"
            cy="50"
            r={r}
            fill="none"
            stroke="color-mix(in oklch, var(--foreground) 10%, transparent)"
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={`${arc} ${2 * Math.PI * r}`}
          />
          <circle
            cx="50"
            cy="50"
            r={r}
            fill="none"
            stroke={tone}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={`${(arc * shown) / 100} ${2 * Math.PI * r}`}
            className="motion-safe:transition-[stroke-dasharray,stroke] motion-safe:duration-[1100ms]"
            style={SETTLE}
          />
        </g>
        {tick ? (
          <line
            {...tick}
            stroke="var(--foreground)"
            strokeWidth="1.25"
            strokeLinecap="round"
            opacity="0.55"
          >
            <title>{t('usage.pace.marker')}</title>
          </line>
        ) : null}
      </svg>
      <div className="relative grid justify-items-center gap-0.5 text-center">
        <span
          className="text-[2.75rem] leading-none font-semibold tracking-[-0.04em] tabular-nums"
          style={{ color: tone }}
        >
          {left}
          <span className="text-lg font-medium tracking-normal">%</span>
        </span>
        <span className="type-micro text-muted-foreground">{t('usage.leftWord')}</span>
      </div>
    </div>
  );
}

/** A horizontal fuel bar for the other windows, with the same time-gone tick. */
export function UsageBar({
  window: w,
  now,
  label,
  className,
  thin = false,
}: {
  window: UsageWindow;
  now: number;
  label: string;
  className?: string;
  thin?: boolean;
}) {
  const { t } = useTranslation();
  const left = leftPct(w);
  const shown = useSettled(left);
  const elapsed = elapsedShare(w, now);
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={left}
      aria-valuetext={t('usage.left', { pct: left })}
      className={cn(
        'relative w-full overflow-visible rounded-full bg-foreground/10',
        thin ? 'h-1' : 'h-2',
        className,
      )}
    >
      <div
        className="h-full rounded-full motion-safe:transition-[width,background-color] motion-safe:duration-[900ms]"
        style={{ ...SETTLE, width: `${shown}%`, backgroundColor: toneVar(w.usedPct) }}
      />
      {elapsed !== null && !thin ? (
        <span
          aria-hidden
          title={t('usage.pace.marker')}
          className="absolute -top-1 -bottom-1 w-px bg-foreground/55"
          style={{ left: `${(1 - elapsed) * 100}%` }}
        />
      ) : null}
    </div>
  );
}

/** "Resets in 2h 14m", ticking. */
export function ResetIn({
  at,
  now,
  className,
}: {
  at: string | null;
  now: number;
  className?: string;
}) {
  const { t } = useTranslation();
  if (!at) return <span className={className}>{t('usage.resetsUnknown')}</span>;
  const ms = Date.parse(at) - now;
  return (
    <time
      dateTime={at}
      title={new Date(at).toLocaleString()}
      className={cn('tabular-nums', className)}
    >
      {t('usage.resetsIn', { time: formatDuration(ms) })}
    </time>
  );
}
