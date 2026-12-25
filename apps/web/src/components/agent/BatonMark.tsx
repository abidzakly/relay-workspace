import { cn } from '@/lib/utils';

/** The relay baton: a short rod with a ribbon. On the pass that answers now. */
export function BatonMark({
  className,
  live = false,
  title,
}: {
  className?: string;
  live?: boolean;
  title?: string;
}) {
  return (
    <span className={cn('acct-baton', live && 'acct-baton-live')} title={title}>
      <svg
        viewBox="0 0 24 24"
        className={cn('size-4', className)}
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        aria-hidden={title ? undefined : true}
        role={title ? 'img' : undefined}
        aria-label={title}
      >
        <g transform="rotate(-35 12 12)">
          <rect x="3" y="9" width="18" height="6" rx="3" fill="currentColor" stroke="none" />
          <path d="M8.5 9v6M15.5 9v6" stroke="var(--background)" strokeWidth="1.4" />
        </g>
      </svg>
    </span>
  );
}
