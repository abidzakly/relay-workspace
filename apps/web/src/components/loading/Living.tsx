import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { Spinner } from './Spinner';
import './loaders.css';

/** One step of a load: shown from `at` seconds until the next step's time. */
export type LoadStep = { at: number; text: ReactNode };

/** Seconds since `active` turned on, ticking a few times a second; 0 while off. */
export function useElapsed(active: boolean): number {
  const [s, setS] = useState(0);
  useEffect(() => {
    if (!active) return;
    const start = performance.now();
    const id = window.setInterval(() => setS((performance.now() - start) / 1000), 120);
    return () => {
      window.clearInterval(id);
      setS(0);
    };
  }, [active]);
  return s;
}

/** The caption's own steps, then the shared "still at it" lines for a load that runs long. */
export function useSlowSteps(first: ReactNode): LoadStep[] {
  const { t } = useTranslation();
  return [
    { at: 0, text: first },
    { at: 4, text: t('shell.loadingSlow') },
    { at: 12, text: t('shell.loadingSlower') },
  ];
}

/** Each block rises in a beat after the one above it. */
export const rise = (i: number): CSSProperties => ({ animationDelay: `${60 + i * 55}ms` });

/**
 * A thin red-pen bar on its parent's top or bottom edge (the parent must be `relative`). It eases toward 90% while
 * loading, never claiming done before the data is in, then fills and fades once it lands. `tau` is how slow the
 * creep is, in seconds: about a fifth of the load's usual length.
 */
export function LoadBar({
  loading,
  tau = 1.8,
  edge = 'bottom',
}: {
  loading: boolean;
  tau?: number;
  edge?: 'top' | 'bottom';
}) {
  const [shown, setShown] = useState(loading);
  const [finishing, setFinishing] = useState(false);
  const t = useElapsed(loading);
  useEffect(() => {
    if (loading) {
      setShown(true);
      setFinishing(false);
      return;
    }
    if (!shown) return;
    setFinishing(true);
    const id = window.setTimeout(() => setShown(false), 450);
    return () => window.clearTimeout(id);
  }, [loading, shown]);
  if (!shown) return null;
  const p = finishing ? 1 : 0.9 * (1 - Math.exp(-t / tau));
  return (
    <span
      aria-hidden
      className="ld-bar"
      data-edge={edge}
      data-finishing={finishing || undefined}
      style={{ transform: `scaleX(${Math.max(0.04, p).toFixed(3)})` }}
    />
  );
}

/** The loading caption: steps through what is being read, so a long wait still looks alive. */
export function LoadStage({
  steps,
  className,
  captionClassName,
}: {
  steps: LoadStep[];
  className?: string;
  captionClassName?: string;
}) {
  const s = useElapsed(true);
  let i = 0;
  steps.forEach((st, k) => {
    if (s >= st.at) i = k;
  });
  return (
    <p className={cn('flex items-center gap-2 text-sm text-muted-foreground', className)}>
      <Spinner className="size-4 shrink-0" />
      <span key={i} className={cn('ld-step', captionClassName)}>
        {steps[i]?.text}
      </span>
    </p>
  );
}

/**
 * A panel, dialog or drawer section that is loading: the red-pen bar along its top, a caption that steps through the
 * work, and the outline of what is coming. Pass `steps` for a load with its own story, or just `label` to get the
 * shared "still at it" steps after it.
 */
export function LoadingBlock({
  label,
  steps,
  skeleton,
  tau,
  className,
}: {
  label?: ReactNode;
  steps?: LoadStep[];
  skeleton?: ReactNode;
  tau?: number;
  className?: string;
}) {
  const { t } = useTranslation();
  const slow = useSlowSteps(label ?? t('shell.loading'));
  const all = steps ?? slow;
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={cn('relative grid min-w-0 content-start gap-3 pt-2', className)}
    >
      <LoadBar loading tau={tau} edge="top" />
      <div className="ld-rise" style={rise(0)}>
        <LoadStage steps={all} />
      </div>
      {skeleton && (
        <div className="ld-rise min-w-0" style={rise(1)}>
          {skeleton}
        </div>
      )}
    </div>
  );
}
