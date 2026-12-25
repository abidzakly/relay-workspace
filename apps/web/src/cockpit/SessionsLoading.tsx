import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Skeleton, Spinner } from '@/components/loading';
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * The session list on its way, where "no sessions" would otherwise show. Shown after a beat (a quick load does not
 * flicker), with a note when the host agent is slow to answer, as it can be right after Relay starts.
 */
export function SessionsLoading({ variant }: { variant: 'rows' | 'pane' | 'dock' }) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const a = setTimeout(() => setShown(true), 200);
    const b = setTimeout(() => setSlow(true), 4_000);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, []);
  if (!shown) return null;

  const line = (
    <span className="flex items-center gap-1.5">
      <Spinner className="size-3.5 shrink-0" aria-hidden />
      {t('cockpit.load.sessions')}
    </span>
  );
  const note = slow ? <span className="text-2xs">{t('cockpit.load.sessionsSlow')}</span> : null;

  if (variant === 'dock') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="grid place-items-center gap-0.5 px-4 text-xs text-muted-foreground"
      >
        {line}
        {note}
      </div>
    );
  }
  if (variant === 'pane') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="grid flex-1 place-items-center p-8 text-center text-sm text-muted-foreground"
      >
        <div className="grid justify-items-center gap-2">
          {line}
          {note}
        </div>
      </div>
    );
  }
  return (
    <div role="status" aria-live="polite" className="grid gap-2 px-2 py-1">
      <div aria-hidden className="grid gap-2">
        {[70, 52, 62].map((w, i) => (
          <div key={i} className="flex items-center gap-2" style={{ opacity: 1 - i * 0.25 }}>
            <Skeleton className="size-2 shrink-0 rounded-full" />
            <Skeleton className="h-3" style={{ width: `${w}%` }} />
          </div>
        ))}
      </div>
      <p className="grid gap-0.5 text-2xs text-muted-foreground">
        {line}
        {note}
      </p>
    </div>
  );
}

/** The session list failed with nothing to show: say so, with a way to try again, instead of "no sessions". */
export function SessionsLoadError({
  error,
  onRetry,
  compact = false,
}: {
  error: unknown;
  onRetry: () => void;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className={cn(
        'grid justify-items-start gap-1.5 text-muted-foreground',
        compact
          ? 'px-2 py-1 text-2xs'
          : 'flex-1 place-content-center justify-items-center p-8 text-center text-sm',
      )}
    >
      <p className="font-medium text-destructive">{t('cockpit.load.sessionsFailed')}</p>
      <p className="break-words">{describeError(error)}</p>
      <Button size="sm" variant="outline" onClick={onRetry}>
        {t('cockpit.load.retry')}
      </Button>
    </div>
  );
}
