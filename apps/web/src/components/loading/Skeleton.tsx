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

const INDENT = [0, 1, 2, 2, 3, 2, 1, 1, 2, 0, 1, 2];
const CODE = [62, 48, 74, 38, 56, 66, 30, 52, 44, 70, 36, 58];

/** Source code: a line-number gutter and lines of varied indent, like the viewer or a diff. */
export function SkeletonCode({ count = 12, className }: { count?: number; className?: string }) {
  return (
    <div aria-hidden className={cn('ld-skeleton-card grid gap-2 p-4 font-mono', className)}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="h-2.5 w-5 shrink-0 opacity-60" />
          <Skeleton
            className="h-2.5"
            style={{
              marginLeft: `${INDENT[i % INDENT.length]! * 1.25}rem`,
              width: `${CODE[i % CODE.length]}%`,
            }}
          />
        </div>
      ))}
    </div>
  );
}

/** A changed-file list: an icon, a path, and the +/- count. */
export function SkeletonFiles({ count = 6, className }: { count?: number; className?: string }) {
  return (
    <div aria-hidden className={cn('ld-skeleton-card divide-y divide-border', className)}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3">
          <Skeleton className="size-4 shrink-0 rounded-sm" />
          <Skeleton className="h-3" style={{ width: `${WIDTHS[i % WIDTHS.length]! * 0.7}%` }} />
          <Skeleton className="ml-auto h-4 w-14 shrink-0 rounded-full" />
        </div>
      ))}
    </div>
  );
}

/** A whole page still on its way: a heading, a lead line, then a grid of cards. */
export function SkeletonPage({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn('grid gap-5', className)}>
      <div className="grid gap-3">
        <Skeleton className="h-2.5 w-24" />
        <Skeleton className="h-9 w-2/5" />
        <Skeleton className="h-3 w-3/5" />
      </div>
      <SkeletonCards count={6} />
    </div>
  );
}

/** A document page, like a PDF waiting to render. */
export function SkeletonDoc({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn(
        'ld-skeleton-card mx-auto grid aspect-[1/1.3] w-full max-w-xl content-start gap-4 p-8',
        className,
      )}
    >
      <Skeleton className="h-5 w-1/2" />
      <SkeletonLines count={5} />
      <Skeleton className="h-24 w-full" />
      <SkeletonLines count={4} />
    </div>
  );
}
