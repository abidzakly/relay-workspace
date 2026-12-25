import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AccountHue, AgentKind } from '@relay/shared';
import { cn } from '@/lib/utils';
import './agent.css';

/**
 * The look shared by every account surface: each agent's mark, each pass's ink, the live countdown to a reset.
 * Marks are drawn, not logos: a sun for Claude, a hex nut for Codex, a pointer for Cursor, an orbit for Antigravity.
 */

export const HUE_FILL: Record<AccountHue, string> = {
  river: 'var(--river)',
  plum: 'var(--plum)',
  rosewood: 'var(--rosewood)',
  olive: 'var(--olive)',
  sea: 'var(--sea)',
  stone: 'var(--stone)',
};

export const HUE_INK: Record<AccountHue, string> = {
  river: 'var(--river-ink)',
  plum: 'var(--plum-ink)',
  rosewood: 'var(--rosewood-ink)',
  olive: 'var(--olive-ink)',
  sea: 'var(--sea-ink)',
  stone: 'var(--stone-ink)',
};

const MARKS: Record<AgentKind, React.ReactNode> = {
  claude: (
    <g strokeLinecap="round">
      {Array.from({ length: 8 }, (_, i) => {
        const a = (i * Math.PI) / 4;
        return (
          <line
            key={i}
            x1={12 + Math.cos(a) * 3}
            y1={12 + Math.sin(a) * 3}
            x2={12 + Math.cos(a) * (i % 2 ? 7 : 9)}
            y2={12 + Math.sin(a) * (i % 2 ? 7 : 9)}
          />
        );
      })}
    </g>
  ),
  codex: (
    <g strokeLinejoin="round">
      <path d="M12 3.5 19.4 7.75v8.5L12 20.5 4.6 16.25v-8.5Z" />
      <circle cx="12" cy="12" r="3" />
    </g>
  ),
  cursor: <path d="M6 4.5 18.5 11l-5.6 1.6L10.4 18.5Z" strokeLinejoin="round" />,
  antigravity: (
    <g>
      <ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(-28 12 12)" />
      <circle cx="12" cy="12" r="2.6" />
      <circle cx="19.2" cy="8.2" r="1.1" fill="currentColor" stroke="none" />
    </g>
  ),
};

/** An agent's mark, in ink. */
export function AgentGlyph({ kind, className }: { kind: AgentKind; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      className={cn('size-4 shrink-0', className)}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
    >
      {MARKS[kind]}
    </svg>
  );
}

/** A round ink seal: the agent's mark on the pass's hue. */
export function AgentSeal({
  kind,
  hue = 'stone',
  size = 'md',
  className,
}: {
  kind: AgentKind;
  hue?: AccountHue;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn('acct-seal', `acct-seal-${size}`, className)}
      style={{ '--seal-fill': HUE_FILL[hue], '--seal-ink': HUE_INK[hue] } as React.CSSProperties}
    >
      <AgentGlyph
        kind={kind}
        className={size === 'lg' ? 'size-6' : size === 'sm' ? 'size-3' : 'size-4'}
      />
    </span>
  );
}

/** The current time, ticking every `everyMs` while `on`. */
export function useNow(on = true, everyMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    // Catch up at once: the clock stood still while off.
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(id);
  }, [on, everyMs]);
  return now;
}

/** "2h 14m", "48s", "3d 4h": the two largest units of a duration. */
export function shortDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(sec).padStart(2, '0')}s`;
  return `${sec}s`;
}

/** "15:00" today, "Thu 15:00" this week, "13 Dec 15:00" further out, in the page's language. */
export function useClock() {
  const { i18n } = useTranslation();
  return (at: number, now = Date.now()): string => {
    const d = new Date(at);
    const days = (at - now) / 86_400_000;
    const time = d.toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' });
    if (new Date(now).toDateString() === d.toDateString()) return time;
    if (days < 6) return `${d.toLocaleDateString(i18n.language, { weekday: 'short' })} ${time}`;
    return `${d.toLocaleDateString(i18n.language, { day: 'numeric', month: 'short' })} ${time}`;
  };
}

/**
 * A live "back in 2h 14m" countdown, with the reset's clock time. Shows "any moment" in the last seconds, so the
 * number never sits at zero waiting for the next check.
 */
export function Countdown({
  until,
  now,
  className,
  withClock = true,
}: {
  until: number;
  now: number;
  className?: string;
  withClock?: boolean;
}) {
  const { t } = useTranslation();
  const clock = useClock();
  const left = until - now;
  return (
    <time
      dateTime={new Date(until).toISOString()}
      title={new Date(until).toLocaleString()}
      className={cn('tabular-nums', className)}
    >
      {left <= 5_000
        ? t('accounts.anyMoment')
        : withClock
          ? t('accounts.backInAt', { time: shortDuration(left), clock: clock(until, now) })
          : t('accounts.backIn', { time: shortDuration(left) })}
    </time>
  );
}

/** A ring that drains from full (just limited) to empty (reset now), around whatever it holds. */
export function RestRing({
  from,
  until,
  now,
  size = 44,
  children,
}: {
  from: number;
  until: number;
  now: number;
  size?: number;
  children?: React.ReactNode;
}) {
  const total = Math.max(1, until - from);
  const left = Math.min(1, Math.max(0, (until - now) / total));
  const r = 20;
  const c = 2 * Math.PI * r;
  return (
    <span
      className="relative grid shrink-0 place-items-center"
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 48 48" className="absolute inset-0 size-full -rotate-90" aria-hidden>
        <circle
          cx="24"
          cy="24"
          r={r}
          fill="none"
          stroke="color-mix(in oklch, var(--foreground) 10%, transparent)"
          strokeWidth="3"
        />
        <circle
          cx="24"
          cy="24"
          r={r}
          fill="none"
          stroke="var(--warning)"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={`${c * left} ${c}`}
          className="motion-safe:transition-[stroke-dasharray] motion-safe:duration-1000"
        />
      </svg>
      {children}
    </span>
  );
}
