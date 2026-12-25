import { useTranslation } from 'react-i18next';
import { useNow } from '@/lib/useNow';
import { formatAgoIn, formatClockIn, formatDateTimeIn } from '@/lib/relativeTime';
import { cn } from '@/lib/utils';

/**
 * When an action happened: "14:32 · 3 minutes ago" in the UI language, the full date and time on hover. Renders
 * nothing for data saved before stamps existed.
 */
export function Stamp({ at, className }: { at: number | null | undefined; className?: string }) {
  const { i18n } = useTranslation();
  const now = useNow();
  if (at == null || !Number.isFinite(at)) return null;
  const lang = i18n.language;
  return (
    <time
      dateTime={new Date(at).toISOString()}
      title={formatDateTimeIn(lang, at)}
      className={cn('text-2xs whitespace-nowrap text-muted-foreground tabular-nums', className)}
    >
      {formatClockIn(lang, at, now)} · {formatAgoIn(lang, at, now)}
    </time>
  );
}
