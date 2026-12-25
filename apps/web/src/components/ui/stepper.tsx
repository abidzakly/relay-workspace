import { Minus, Plus } from 'lucide-react';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { cn } from '@/lib/utils';

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
/** Steps like 0.05 add up to 0.15000000000000002; round to the step's decimals. */
const snap = (v: number, step: number) => {
  const decimals = (String(step).split('.')[1] ?? '').length;
  return Number(v.toFixed(decimals));
};

/**
 * A number nudged with − and +, for small exact values (targets, counts). Holding a button repeats; arrow keys,
 * Page Up/Down (ten steps) and Home/End work on the value itself, which is an ARIA spinbutton.
 */
export function Stepper({
  value,
  min,
  max,
  step = 1,
  onChange,
  format = String,
  id,
  disabled,
  className,
  'aria-label': ariaLabel,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  id?: string;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}) {
  const latest = useRef(value);
  latest.current = value;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);

  const nudge = (by: number) => {
    const next = clamp(snap(latest.current + by, step), min, max);
    if (next !== latest.current) {
      latest.current = next;
      onChange(next);
    }
  };
  const hold = (by: number) => {
    nudge(by);
    const again = (delay: number) => {
      timer.current = setTimeout(() => {
        nudge(by);
        again(60);
      }, delay);
    };
    again(400);
  };
  const onKey = (e: KeyboardEvent<HTMLSpanElement>) => {
    const by: Record<string, number> = {
      ArrowUp: step,
      ArrowRight: step,
      ArrowDown: -step,
      ArrowLeft: -step,
      PageUp: step * 10,
      PageDown: -step * 10,
    };
    if (e.key in by) nudge(by[e.key]!);
    else if (e.key === 'Home') nudge(min - latest.current);
    else if (e.key === 'End') nudge(max - latest.current);
    else return;
    e.preventDefault();
  };
  const button = (by: number, label: string, Icon: typeof Plus, off: boolean) => (
    <button
      type="button"
      tabIndex={-1}
      aria-label={`${label}${ariaLabel ? ` ${ariaLabel}` : ''}`}
      disabled={disabled || off}
      className="grid size-7 place-items-center rounded-control text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
      onPointerDown={(e) => {
        e.preventDefault();
        hold(by);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
    >
      <Icon className="size-3.5" />
    </button>
  );

  return (
    <span
      className={cn(
        'inline-flex h-8 items-center gap-0.5 rounded-control border border-input bg-card/60 px-0.5',
        disabled && 'opacity-50',
        className,
      )}
    >
      {button(-step, 'Decrease', Minus, value <= min)}
      <span
        id={id}
        role="spinbutton"
        tabIndex={disabled ? -1 : 0}
        aria-label={ariaLabel}
        aria-valuenow={value}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuetext={format(value)}
        aria-disabled={disabled || undefined}
        className="min-w-12 rounded-sm px-1 text-center font-mono text-sm tabular-nums outline-none focus-visible:ring-1 focus-visible:ring-ring"
        onKeyDown={disabled ? undefined : onKey}
      >
        {format(value)}
      </span>
      {button(step, 'Increase', Plus, value >= max)}
    </span>
  );
}
