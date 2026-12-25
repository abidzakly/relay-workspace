import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import type { HelperState } from './Helper';

/**
 * A session's state as a small dot, the same in every session list: green while it works, a pulsing emphasis dot when
 * it waits on you (a question, a permission, a plan), a hollow green ring for a finished turn you have not opened yet,
 * grey for the rest. `badge`: sits on the corner of the helper figure, with a ring that cuts it out of the background.
 */
export function StatusDot({
  state,
  badge = false,
  className,
}: {
  state: HelperState;
  badge?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const needs = state === 'needs-you';
  const unread = state === 'done';
  const fill =
    state === 'working' || state === 'finished'
      ? 'bg-moss'
      : needs
        ? 'bg-emphasis'
        : unread
          ? 'border-[1.5px] border-moss bg-background'
          : state === 'failed'
            ? 'bg-destructive'
            : 'bg-muted-foreground/40';
  return (
    <span className={cn('relative inline-flex shrink-0', badge ? 'size-2' : 'size-1.5', className)}>
      {needs && (
        <span
          aria-hidden
          className="absolute inset-0 rounded-full bg-emphasis/60 motion-safe:animate-ping"
        />
      )}
      <span
        aria-hidden
        className={cn('relative size-full rounded-full', fill, badge && 'ring-2 ring-background')}
      />
      {(needs || unread) && (
        <span className="sr-only">
          {needs ? t('cockpit.status.needsYou') : t('cockpit.status.unread')}
        </span>
      )}
    </span>
  );
}
