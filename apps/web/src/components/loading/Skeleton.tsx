import type { CSSProperties } from 'react';
import { cn } from '@/lib/utils';
import './loaders.css';

/** One placeholder bar. Size it with Tailwind (`h-3 w-40`) or a width in `style`. */
export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return <span aria-hidden className={cn('ld-skeleton', className)} style={style} />;
}

const WIDTHS = [72, 48, 86, 60, 78, 54];

/** A paragraph-shaped block: lines of uneven length. */
export function SkeletonLines({ count = 4, className }: { count?: number; className?: string }) {
  return (
    <div aria-hidden className={cn('grid gap-2.5', className)}>
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} className="h-3" style={{ width: `${WIDTHS[i % WIDTHS.length]}%` }} />
      ))}
    </div>
  );
}

/** A list: a mark, a title and a meta line per row, like an inbox or a log. */
export function SkeletonRows({ count = 5, className }: { count?: number; className?: string }) {
  return (
    <div aria-hidden className={cn('ld-skeleton-card divide-y divide-border', className)}>
      {Array.from({ length: count }, (_, i) => (
        <div
          key={i}
          className="flex items-center gap-3 px-4 py-3.5"
          style={{ opacity: 1 - i * (0.6 / count) }}
        >
          <Skeleton className="size-7 shrink-0 rounded-full" />
          <div className="grid flex-1 gap-2">
            <Skeleton className="h-3.5" style={{ width: `${WIDTHS[i % WIDTHS.length]}%` }} />
            <Skeleton className="h-2.5 w-1/4" />
          </div>
          <Skeleton className="hidden h-5 w-16 rounded-full sm:block" />
        </div>
      ))}
    </div>
  );
}

/** A grid of tiles, like a scorecard or a board of builds. */
export function SkeletonCards({ count = 6, className }: { count?: number; className?: string }) {
  return (
    <div aria-hidden className={cn('grid gap-3 sm:grid-cols-2 lg:grid-cols-3', className)}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="ld-skeleton-card grid gap-3 p-4">
          <Skeleton className="h-2.5 w-1/3" />
          <Skeleton className="h-7 w-1/2" />
          <Skeleton className="h-2.5" style={{ width: `${WIDTHS[i % WIDTHS.length]}%` }} />
        </div>
      ))}
    </div>
  );
}
