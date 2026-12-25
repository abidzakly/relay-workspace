import { AnimatePresence, motion } from 'motion/react';
import { Check, ChevronDown, Infinity as AutoIcon, Settings2 } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { AGENT_LABELS, type AgentKind } from '@relay/shared';
import type { AgentPick } from '@/lib/agentPin';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';
import { AgentGlyph, AgentSeal, Countdown, HUE_INK, useNow } from './agentLook';
import { BatonMark } from './BatonMark';
import { peakUsed, useAccountBoard, type AccountRow } from './useAccountBoard';

/**
 * The agent switch next to an AI text box: a pill naming who answers ("Claude · Work"), and a panel of every agent
 * with its passes. Each pass shows how full its plan is, or when a resting one is back. "Auto" follows Relay's chain
 * (the baton holder, then the next pass, then the next agent). Picking again mid-conversation is the switch: the page
 * keeps the history, so the next answer comes from the new pick with everything said so far.
 */
export function AgentSwitch({
  value,
  onChange,
  allowAuto = true,
  kinds,
  align = 'start',
  side = 'bottom',
  size = 'sm',
  hint,
  className,
  label,
}: {
  value: AgentPick | null;
  onChange: (pick: AgentPick | null) => void;
  /** Offer "Auto" (Relay's chain). Off for a session, which always runs as one agent. */
  allowAuto?: boolean;
  /** Only these agents (e.g. the ones a feature supports). */
  kinds?: readonly AgentKind[];
  align?: 'start' | 'end';
  side?: 'top' | 'bottom';
  size?: 'sm' | 'md';
  /** A line under the list, e.g. "Switches after this turn". */
  hint?: string;
  className?: string;
  /** Accessible name of the pill. */
  label?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<React.CSSProperties>({});
  const panelId = useId();
  const reduced = useReducedMotion();
  const board = useAccountBoard(open);
  const anyResting = board.rows.some((r) => r.restUntil);
  const now = useNow(open && anyResting);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!root.current?.contains(target) && !panel.current?.contains(target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // The panel is portalled with fixed coordinates, so a sidebar or dialog that clips its overflow never cuts it.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = root.current?.getBoundingClientRect();
      if (!r) return;
      const width = Math.min(352, window.innerWidth - 32);
      const left =
        align === 'end'
          ? Math.max(8, r.right - width)
          : Math.min(Math.max(8, r.left), window.innerWidth - width - 8);
      setPos({
        left,
        width,
        ...(side === 'top' ? { bottom: window.innerHeight - r.top + 8 } : { top: r.bottom + 8 }),
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, side, align]);

  const shownKinds = (kinds ?? (Object.keys(board.byKind) as AgentKind[])).filter(
    (k) => board.installed.has(k) || k === value?.kind,
  );
  const picked = value ? board.rows.find((r) => r.id === value.accountId) : undefined;
  const holder = value ? board.byKind[value.kind]?.find((r) => r.active) : undefined;
  const shown = picked ?? holder;
  const pillText = value
    ? `${AGENT_LABELS[value.kind]}${shown && board.byKind[value.kind].length > 1 ? ` · ${shown.label}` : ''}`
    : t('accounts.switch.auto');
  const resting = shown?.restUntil ?? null;

  const pick = (p: AgentPick | null) => {
    onChange(p);
    setOpen(false);
  };

  return (
    <div ref={root} className={cn('relative inline-flex min-w-0', className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-haspopup="dialog"
        aria-label={label ?? t('accounts.switch.label', { who: pillText })}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'group tactile inline-flex min-w-0 items-center gap-1.5 rounded-full border bg-background/70 font-medium backdrop-blur-sm',
          'hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3 text-sm',
          resting && 'border-warning/50',
        )}
      >
        {value ? (
          <span style={{ color: shown ? HUE_INK[shown.hue] : undefined }} className="inline-grid">
            <AgentGlyph kind={value.kind} className="size-3.5" />
          </span>
        ) : (
          <AutoIcon className="size-3.5 text-muted-foreground" aria-hidden />
        )}
        <span className="min-w-0 truncate">{pillText}</span>
        {resting && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />}
        <ChevronDown
          className={cn(
            'size-3 shrink-0 text-muted-foreground transition-transform',
            open && 'rotate-180',
          )}
          aria-hidden
        />
      </button>
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              ref={panel}
              data-floating-menu=""
              style={pos}
              id={panelId}
              role="dialog"
              aria-label={t('accounts.switch.title')}
              initial={
                reduced ? { opacity: 0 } : { opacity: 0, y: side === 'top' ? 6 : -6, scale: 0.98 }
              }
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={
                reduced ? { opacity: 0 } : { opacity: 0, y: side === 'top' ? 4 : -4, scale: 0.98 }
              }
              transition={SPRING.settle}
              className={cn(
                'pointer-events-auto fixed z-[70] overflow-hidden rounded-surface border bg-popover shadow-float',
              )}
            >
              <div className="flex items-baseline justify-between gap-2 border-b px-3.5 pt-3 pb-2">
                <p className="text-sm font-medium">
                  {t('accounts.switch.titleLead')}{' '}
                  <span className="type-accent text-base">{t('accounts.switch.titleAccent')}</span>
                </p>
                <Link
                  to="/settings#ai-accounts"
                  onClick={() => setOpen(false)}
                  className="inline-flex items-center gap-1 text-2xs text-muted-foreground hover:text-foreground"
                >
                  <Settings2 className="size-3" aria-hidden />
                  {t('accounts.switch.manage')}
                </Link>
              </div>
              <div className="max-h-[min(26rem,60dvh)] overflow-y-auto p-1.5">
                {allowAuto && (
                  <button
                    type="button"
                    onClick={() => pick(null)}
                    aria-pressed={value === null}
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-control px-2.5 py-2 text-left',
                      value === null ? 'bg-accent' : 'hover:bg-accent/60',
                    )}
                  >
                    <span className="grid size-7 place-items-center rounded-full border border-dashed text-muted-foreground">
                      <AutoIcon className="size-3.5" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{t('accounts.switch.auto')}</span>
                      <span className="block text-2xs text-muted-foreground">
                        {t('accounts.switch.autoHint')}
                      </span>
                    </span>
                    {value === null && <Check className="size-4 text-foreground" aria-hidden />}
                  </button>
                )}
                {board.isLoading && (
                  <p className="px-2.5 py-3 text-xs text-muted-foreground">
                    {t('accounts.loading')}
                  </p>
                )}
                {shownKinds.map((k) => (
                  <AgentGroup
                    key={k}
                    kind={k}
                    rows={board.byKind[k] ?? []}
                    value={value}
                    now={now}
                    onPick={pick}
                  />
                ))}
              </div>
              {hint && (
                <p className="border-t px-3.5 py-2 text-2xs text-muted-foreground">{hint}</p>
              )}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  );
}

function AgentGroup({
  kind,
  rows,
  value,
  now,
  onPick,
}: {
  kind: AgentKind;
  rows: AccountRow[];
  value: AgentPick | null;
  now: number;
  onPick: (p: AgentPick) => void;
}) {
  const { t } = useTranslation();
  const usable = rows.filter((r) => !r.disabled);
  const allResting = usable.length > 0 && usable.every((r) => r.restUntil);
  const agentPicked = value?.kind === kind && !value.accountId;
  return (
    <section className="mt-1 first:mt-0">
      <button
        type="button"
        onClick={() => onPick({ kind })}
        aria-pressed={agentPicked}
        className={cn(
          'flex w-full items-center gap-2 rounded-control px-2.5 pt-2 pb-1 text-left',
          agentPicked ? 'bg-accent' : 'hover:bg-accent/60',
        )}
      >
        <AgentGlyph kind={kind} className="size-3.5 text-muted-foreground" />
        <span className="type-micro flex-1 text-muted-foreground">{AGENT_LABELS[kind]}</span>
        <span className="text-2xs text-muted-foreground">
          {allResting ? t('accounts.switch.allResting') : t('accounts.switch.whoeverHolds')}
        </span>
        {agentPicked && <Check className="size-3.5" aria-hidden />}
      </button>
      <ul className="grid gap-0.5 pb-1">
        {usable.map((r) => {
          const on = value?.kind === kind && value.accountId === r.id;
          const peak = peakUsed(r);
          return (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => onPick({ kind, accountId: r.id })}
                aria-pressed={on}
                title={r.restUntil ? t('accounts.switch.willFail') : undefined}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-control px-2.5 py-1.5 pl-4 text-left',
                  on ? 'bg-accent' : 'hover:bg-accent/60',
                  r.restUntil && 'opacity-75',
                )}
              >
                <AgentSeal kind={kind} hue={r.hue} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-sm">
                    <span className="truncate">{r.label}</span>
                    {r.active && (
                      <BatonMark className="size-3.5" title={t('accounts.holdsBaton')} />
                    )}
                  </span>
                  <span className="block truncate text-2xs text-muted-foreground">
                    {r.restUntil ? (
                      <Countdown until={r.restUntil} now={now} className="text-warning" />
                    ) : r.runtime.state === 'signed_out' ? (
                      t('accounts.state.signedOut')
                    ) : (
                      (r.email ?? r.plan ?? t('accounts.method.default'))
                    )}
                  </span>
                </span>
                {peak !== null && !r.restUntil && (
                  <span
                    className="h-1 w-10 shrink-0 overflow-hidden rounded-full bg-foreground/10"
                    title={t('accounts.usedPct', { pct: Math.round(peak) })}
                  >
                    <span
                      className="block h-full rounded-full"
                      style={{
                        width: `${Math.max(4, 100 - peak)}%`,
                        background:
                          peak >= 90
                            ? 'var(--destructive)'
                            : peak >= 70
                              ? 'var(--warning)'
                              : 'var(--foreground)',
                      }}
                    />
                  </span>
                )}
                {on && <Check className="size-4 shrink-0" aria-hidden />}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
