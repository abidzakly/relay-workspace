import { Check } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Skeleton, Spinner } from '@/components/loading';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { fractionOf, type LoadProgress, type LoadStage } from './progress';

/** The shape the document will take, so the placeholder already looks like it. */
export type LoaderShape = 'pdf' | 'docx' | 'xlsx' | 'text';

const STEPS = ['download', 'parse', 'layout'] as const satisfies readonly LoadStage[];

const mb = (bytes: number, lang: string) =>
  new Intl.NumberFormat(lang, { maximumFractionDigits: bytes < 10 * 1024 * 1024 ? 1 : 0 }).format(
    bytes / (1024 * 1024),
  );

/** One line saying what is happening now, with numbers where they are known. */
export function captionOf(t: TFunction, lang: string, shape: LoaderShape, p: LoadProgress | null) {
  const counted = p?.total !== undefined && p.done !== undefined;
  switch (p?.stage ?? 'download') {
    case 'download':
      return counted && p?.total
        ? t('shell.reader.loading.download', { done: mb(p.done!, lang), total: mb(p.total, lang) })
        : t('shell.reader.loading.downloadOpen');
    case 'parse':
      if (counted && p?.unit === 'pages')
        return t('shell.reader.loading.parsePages', { done: p.done, total: p.total });
      return shape === 'xlsx'
        ? t('shell.reader.loading.parseXlsx')
        : shape === 'docx'
          ? t('shell.reader.loading.parseDocx')
          : t('shell.reader.loading.parsePdf');
    case 'layout':
      if (counted && p?.unit === 'pages')
        return t('shell.reader.loading.layoutPages', { done: p.done, total: p.total });
      return shape === 'xlsx'
        ? t('shell.reader.loading.layoutXlsx')
        : t('shell.reader.loading.layoutDocx');
    case 'text':
      return t('shell.reader.loading.text');
  }
}

/** A thin bar: filled to the fraction when it is known, a sweep while it is not. */
export function LoadBar({
  fraction,
  label,
  className,
}: {
  fraction: number | null;
  label: string;
  className?: string;
}) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={fraction === null ? undefined : Math.round(fraction * 100)}
      aria-valuetext={label}
      className={cn('doc-loader-bar', className)}
      data-indeterminate={fraction === null || undefined}
    >
      <span
        className="doc-loader-fill"
        style={fraction === null ? undefined : { transform: `scaleX(${Math.max(0.02, fraction)})` }}
      />
    </div>
  );
}

/** Shows only once a wait outlasts `delay`, so a cached load never flashes a loader. */
function useLate(delay: number) {
  const [late, setLate] = useState(delay <= 0);
  useEffect(() => {
    if (delay <= 0) return;
    const id = window.setTimeout(() => setLate(true), delay);
    return () => window.clearTimeout(id);
  }, [delay]);
  return late;
}

function Ghost({ shape }: { shape: LoaderShape }) {
  if (shape === 'xlsx')
    return (
      <div className="doc-loader-grid" aria-hidden>
        {Array.from({ length: 9 * 5 }, (_, i) => (
          <Skeleton
            key={i}
            className={cn('h-3', i < 5 && 'opacity-60')}
            style={{ width: `${[78, 54, 66, 40, 70][i % 5]}%` }}
          />
        ))}
      </div>
    );
  const lines =
    shape === 'text'
      ? [92, 86, 95, 64, 0, 90, 82, 88, 58]
      : [96, 90, 94, 70, 0, 93, 88, 91, 76, 0, 85, 60];
  return (
    <div className="grid gap-2.5" aria-hidden>
      <Skeleton className={cn('mb-3', shape === 'text' ? 'h-8 w-3/5' : 'h-5 w-2/5')} />
      {lines.map((w, i) =>
        w === 0 ? (
          <span key={i} className="h-2" />
        ) : (
          <Skeleton key={i} className="h-2.5" style={{ width: `${w}%` }} />
        ),
      )}
    </div>
  );
}

/**
 * The document being made ready, where it will appear: a ghost sheet in its shape (a PDF page, a Word page, a sheet
 * grid, a Reader page) with a bar along its top edge, the Relay loader with a line on what is happening ("Reading page
 * 14 of 52", "Downloading · 2.4 of 7.8 MB"), and for originals the three steps, ticked as they finish.
 */
export function DocLoader({
  shape,
  progress,
  aspect,
  delay = 150,
  className,
}: {
  shape: LoaderShape;
  progress: LoadProgress | null;
  /** Width / height of the sheet; a PDF passes its first page's. */
  aspect?: number;
  delay?: number;
  className?: string;
}) {
  const { t, i18n } = useTranslation();
  const late = useLate(delay);
  const reduce = useReducedMotion();
  if (!late) return null;
  const caption = captionOf(t, i18n.language, shape, progress);
  const fraction = fractionOf(progress);
  const at = (STEPS as readonly LoadStage[]).indexOf(progress?.stage ?? 'download');
  return (
    <motion.div
      className={cn('doc-loader', className)}
      initial={reduce ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING.settle}
    >
      <div
        className="doc-loader-sheet"
        data-shape={shape}
        style={
          aspect && shape !== 'xlsx' && shape !== 'text'
            ? { aspectRatio: String(aspect) }
            : undefined
        }
      >
        <LoadBar fraction={fraction} label={caption} className="absolute inset-x-0 top-0" />
        <Ghost shape={shape} />
      </div>
      <p className="doc-loader-caption" role="status" aria-live="polite">
        <Spinner className="size-4 shrink-0" />
        <span>{caption}</span>
        {fraction !== null && (
          <span className="font-mono text-micro tabular-nums text-muted-foreground">
            {Math.round(fraction * 100)}%
          </span>
        )}
      </p>
      {shape !== 'text' && (
        <ol className="doc-loader-steps" aria-label={t('shell.reader.loading.stepsLabel')}>
          {STEPS.map((s, i) => {
            const state = i < at ? 'done' : i === at ? 'now' : 'next';
            return (
              <li key={s} data-state={state}>
                <span className="doc-loader-dot" aria-hidden>
                  {state === 'done' && <Check className="size-2.5" />}
                </span>
                {t(`shell.reader.loading.steps.${s}`)}
              </li>
            );
          })}
        </ol>
      )}
    </motion.div>
  );
}

/**
 * Floats over a view that is being swapped for the other mode: the old view stays, dimmed, under this chip until the
 * new one is drawn. Shows only when the swap is slow enough to notice.
 */
export function SwitchingChip({ label }: { label: string }) {
  const late = useLate(120);
  const reduce = useReducedMotion();
  if (!late) return null;
  return (
    <motion.div
      role="status"
      aria-live="polite"
      className="doc-switch-chip"
      initial={reduce ? false : { opacity: 0, y: -6, x: '-50%' }}
      animate={{ opacity: 1, y: 0, x: '-50%' }}
      transition={SPRING.settle}
    >
      <Spinner className="size-4" />
      {label}
    </motion.div>
  );
}

/** An import in progress, in a line: the loader, what it is doing ("Taking the text out · page 14 of 52"), a bar. */
export function TaskLine({
  step,
  error,
  className,
}: {
  step: { label: string; fraction: number | null } | null;
  error: string | null;
  className?: string;
}) {
  if (error)
    return (
      <p role="alert" className={cn('text-sm text-destructive', className)}>
        {error}
      </p>
    );
  if (!step) return null;
  return (
    <div className={cn('doc-task', className)} role="status" aria-live="polite">
      <p className="flex items-center gap-2 text-sm">
        <Spinner className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{step.label}</span>
        {step.fraction !== null && (
          <span className="font-mono text-micro tabular-nums text-muted-foreground">
            {Math.round(step.fraction * 100)}%
          </span>
        )}
      </p>
      <LoadBar fraction={step.fraction} label={step.label} />
    </div>
  );
}
