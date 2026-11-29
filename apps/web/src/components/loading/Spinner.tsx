import type { SVGProps } from 'react';
import { cn } from '@/lib/utils';
import { useLoaderStore, type LoaderStyle } from '@/store/loader';
import './loaders.css';

type MarkProps = Omit<SVGProps<SVGSVGElement>, 'style'> & {
  /** Overrides the style picked in Settings (used by the picker's previews). */
  variant?: LoaderStyle;
  /** Read by screen readers. Without one the mark is decoration, like the icon it replaces. */
  label?: string;
};

/** Relay's "still working" mark, sized like an icon (1em, or a `size-*` class). Replaces a spinning Loader2. */
export function Spinner({ variant, label, className, ...rest }: MarkProps) {
  const picked = useLoaderStore((s) => s.style);
  const style = variant ?? picked;
  return (
    <svg
      viewBox="0 0 24 24"
      width="1em"
      height="1em"
      className={cn('ld-mark', className)}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      {...rest}
    >
      {style === 'orb' ? (
        <>
          <circle className="ld-orb-ring" cx="12" cy="12" r="4" />
          <circle className="ld-orb-ring ld-orb-ring-2" cx="12" cy="12" r="4" />
          <circle className="ld-orb-core ld-accent" cx="12" cy="12" r="5" />
        </>
      ) : style === 'ink' ? (
        <>
          <path className="ld-ink-line" pathLength={1} d="M4 6.5h16" />
          <path className="ld-ink-line ld-ink-line-2" pathLength={1} d="M4 12h12" />
          <path className="ld-ink-line ld-ink-line-3" pathLength={1} d="M4 17.5h8" />
        </>
      ) : (
        <>
          <path className="ld-rule" d="M3 12h18" />
          <circle className="ld-baton-runner" cx="4.5" cy="12" r="2.25" />
          <circle className="ld-baton-runner ld-baton-runner-2" cx="19.5" cy="12" r="2.25" />
          <rect className="ld-baton-stick ld-accent" x="3.5" y="10" width="3" height="4" rx="1.5" />
        </>
      )}
    </svg>
  );
}
