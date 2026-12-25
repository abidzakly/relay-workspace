import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { LoadBar, LoadStage, rise, useSlowSteps, type LoadStep } from './Living';
import { SkeletonCards, SkeletonLines, SkeletonPage, SkeletonRows } from './Skeleton';

type SkeletonShape = 'rows' | 'cards' | 'lines';

interface PageLoaderProps {
  /** What Relay is doing, in its own words ("Reading your reviews…"). Defaults to "Loading…". */
  label?: ReactNode;
  /** The load's own story, step by step. Without it, the label is followed by the shared "still at it" lines. */
  steps?: LoadStep[];
  /** The shape of what is coming. Without one, a whole page's outline (a page whose code is still loading). */
  skeleton?: SkeletonShape | ReactNode;
  /** How many rows or cards the skeleton draws. */
  count?: number;
  className?: string;
}

/**
 * A page or section that is still loading: a red-pen bar creeping along its top, a serif caption that steps on when
 * the load runs long, and the outline of what is coming. It appears after a short delay, so a quick load never
 * flashes it. Without a `skeleton` (a page whose code is still on its way) it draws a whole page's outline.
 */
export function PageLoader({ label, steps, skeleton, count, className }: PageLoaderProps) {
  const { t } = useTranslation();
  const slow = useSlowSteps(label ?? t('shell.loading'));
  const shape =
    skeleton === undefined ? (
      <SkeletonPage />
    ) : skeleton === 'rows' ? (
      <SkeletonRows count={count} />
    ) : skeleton === 'cards' ? (
      <SkeletonCards count={count} />
    ) : skeleton === 'lines' ? (
      <SkeletonLines count={count} />
    ) : (
      skeleton
    );
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={cn('ld-page relative grid gap-3 pt-2', className)}
    >
      <LoadBar loading edge="top" />
      <LoadStage steps={steps ?? slow} captionClassName="ld-caption text-base" />
      <div className="ld-rise" style={rise(1)}>
        {shape}
      </div>
    </div>
  );
}
