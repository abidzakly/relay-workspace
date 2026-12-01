import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

const alertVariants = cva('relative w-full rounded-surface border border-l-2', {
  variants: {
    variant: {
      default: 'bg-card text-card-foreground',
      destructive: 'border-destructive/30 border-l-destructive bg-destructive/5 text-destructive',
      warning: 'border-warning/30 border-l-warning bg-warning/5 text-foreground',
      success: 'border-success/30 border-l-success bg-success/5 text-foreground',
    },
    /** `sm`: inside a dialog, the deck, or a transcript, where the page-level padding is too loud. */
    size: {
      default: 'px-4 py-3 text-sm',
      sm: 'px-3 py-2 text-xs',
    },
  },
  defaultVariants: { variant: 'default', size: 'default' },
});

export function Alert({
  className,
  variant,
  size,
  ...props
}: ComponentProps<'div'> & VariantProps<typeof alertVariants>) {
  return (
    <div role="alert" className={cn(alertVariants({ variant, size }), className)} {...props} />
  );
}
export function AlertTitle({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('mb-1 type-micro', className)} {...props} />;
}
export function AlertDescription({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('opacity-90 wrap-anywhere', className)} {...props} />;
}
