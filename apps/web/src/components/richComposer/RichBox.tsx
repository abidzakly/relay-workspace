import { forwardRef } from 'react';
import { cn } from '@/lib/utils';
import { RichField, type RichFieldHandle, type RichFieldProps } from './RichField';

/**
 * A `RichField` in the bordered box the smaller Cockpit inputs use (an ask card's note, an "Other" answer, an edited
 * message): the same rich editing as the main composer, sized like the textarea it replaces.
 */
export const RichBox = forwardRef<
  RichFieldHandle,
  RichFieldProps & {
    /** Classes of the outer box (background, border radius). */
    boxClassName?: string;
  }
>(function RichBox({ boxClassName, className, ...props }, ref) {
  return (
    <div
      className={cn(
        'relative min-w-0 flex-1 rounded-control border border-input bg-card/60 transition-[border-color,box-shadow] duration-150 focus-within:border-foreground focus-within:ring-1 focus-within:ring-ring',
        props.disabled && 'cursor-not-allowed opacity-50',
        boxClassName,
      )}
    >
      <RichField
        ref={ref}
        {...props}
        className={cn('max-h-[40dvh] overflow-y-auto px-3 py-2 text-sm leading-relaxed', className)}
      />
    </div>
  );
});
