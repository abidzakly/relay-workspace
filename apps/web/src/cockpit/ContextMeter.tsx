import { createContext, useContext } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

/** How full an agent's context window is, in tokens. `estimated`: counted from the text (the agent reports none). */
export interface ContextUsage {
  used: number;
  window: number;
  estimated: boolean;
}

/** The open session's context, for the cards inside its document (the plan card weighs a new session by it). */
export const SessionContextUsage = createContext<ContextUsage | null>(null);
export const useSessionContextUsage = () => useContext(SessionContextUsage);

/** From this fill the meter turns amber, and the plan card suggests running in a new session. */
export const CONTEXT_WARN_PCT = 70;
export const CONTEXT_FULL_PCT = 85;
/** The plan card leads with "run in a new session" from here. */
export const CONTEXT_SPLIT_PCT = 50;
/** A chat suggests continuing in a new session from here. */
export const CONTEXT_FRESH_PCT = 80;

export function contextPct(c: ContextUsage | null | undefined): number | null {
  if (!c || c.window <= 0) return null;
  return Math.min(100, Math.max(0, Math.round((c.used / c.window) * 100)));
}

const tokens = (n: number) =>
  n >= 1_000_000
    ? `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`
    : `${Math.round(n / 1000)}k`;

const tone = (pct: number) =>
  pct >= CONTEXT_FULL_PCT
    ? 'text-destructive'
    : pct >= CONTEXT_WARN_PCT
      ? 'text-warning'
      : 'text-muted-foreground';

/**
 * A small ring and the percentage of the context window in use. `compact`: the chat list's badge (the number only).
 * An estimate shows `≈`, and its tooltip (and the full meter's note) says the agent does not report its context.
 */
export function ContextMeter({
  usage,
  compact = false,
  className,
}: {
  usage: ContextUsage | null | undefined;
  compact?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const pct = contextPct(usage);
  if (!usage || pct === null) return null;
  const approx = usage.estimated ? '≈' : '';
  const title = [
    t('cockpit.context.title', {
      pct,
      used: tokens(usage.used),
      window: tokens(usage.window),
    }),
    usage.estimated ? t('cockpit.context.estimated') : '',
    pct >= CONTEXT_FULL_PCT ? t('cockpit.context.full') : '',
  ]
    .filter(Boolean)
    .join('\n');
  if (compact) {
    return (
      <span
        title={title}
        aria-label={title}
        className={cn('shrink-0 font-mono text-[10px] tabular-nums', tone(pct), className)}
      >
        {approx}
        {pct}%
      </span>
    );
  }
  const r = 6;
  const c = 2 * Math.PI * r;
  return (
    <span
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-label={title}
      title={title}
      className={cn('inline-flex items-center gap-1 text-xs tabular-nums', tone(pct), className)}
    >
      <svg viewBox="0 0 16 16" className="size-3.5 -rotate-90" aria-hidden>
        <circle
          cx="8"
          cy="8"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.2}
          strokeWidth={2}
        />
        <circle
          cx="8"
          cy="8"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct / 100)}
          strokeLinecap="round"
        />
      </svg>
      <span>
        {approx}
        {pct}%
      </span>
      {usage.estimated && (
        <span className="hidden text-[10px] text-muted-foreground sm:inline">
          {t('cockpit.context.estimatedShort')}
        </span>
      )}
    </span>
  );
}
