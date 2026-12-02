import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import '@/review/review.css';

/** The Code Reviewer's segmented switch (`.rv-segmented`), with its labels always shown. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: T;
  options: readonly { value: T; label: string; icon?: ReactNode }[];
  onChange: (v: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn('rv-segmented', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn('rv-segment', value === o.value && 'rv-segment-on')}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}
