import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { SkeletonCards, SkeletonLines, SkeletonRows } from './Skeleton';
import { Spinner } from './Spinner';

type SkeletonShape = 'rows' | 'cards' | 'lines';

interface PageLoaderProps {
  /** What Relay is doing, in its own words ("Reading your reviews…"). Defaults to "Loading…". */
  label?: ReactNode;
  /** The shape of what is coming. Without one, the loader takes the stage on its own (a page still loading). */
  skeleton?: SkeletonShape | ReactNode;
  /** How many rows or cards the skeleton draws. */
  count?: number;
  className?: string;
}

/**
 * A page or section that is still loading: the mark, a serif caption, and the content's outline below it.
 * It appears after a short delay, so a quick load never flashes it.
 */
export function PageLoader({ label, skeleton, count, className }: PageLoaderProps) {
  const { t } = useTranslation();
  const caption = label ?? t('shell.loading');
  if (skeleton === undefined) {
    return (
      <div role="status" aria-live="polite" className={cn('ld-page ld-stage', className)}>
        <Spinner className="size-12" />
        <p className="ld-caption text-lg">{caption}</p>
      </div>
    );
  }
  const shape =
    skeleton === 'rows' ? (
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
      className={cn('ld-page grid gap-3', className)}
    >
      <p className="flex items-center gap-2.5">
        <Spinner className="size-5" />
        <span className="ld-caption text-base">{caption}</span>
      </p>
      {shape}
    </div>
  );
}
