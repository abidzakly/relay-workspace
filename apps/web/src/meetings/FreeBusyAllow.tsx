import { KeyRound } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { useConnect } from '@/lib/oauthApi';

/**
 * Whether guests' busy times are one Allow away: Google is signed in through Relay but `freebusy` is not granted.
 * `start` opens Google's page for it; `waiting` while that tab is open.
 */
export function useFreeBusy() {
  const c = useConnect('google', (s) => s.google.features.includes('freebusy'));
  const g = c.status.data?.google;
  return {
    missing: !!g?.connected && !g.features.includes('freebusy'),
    on: !!g?.features.includes('freebusy'),
    allow: () => c.start.mutate('freebusy'),
    busy: c.start.isPending || c.waiting,
    waiting: c.waiting,
    error: c.start.error ?? null,
  };
}

/**
 * One line with an Allow button, shown where guests are: Relay cannot see when they are busy yet. Nothing when it can,
 * or when Google is not signed in through Relay.
 */
export function FreeBusyAllow({ count }: { count: number }) {
  const { t } = useTranslation();
  const fb = useFreeBusy();
  if (!fb.missing || count === 0) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
      {t('meetings.findTime.allowLede', { count })}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-auto gap-1 px-1 py-0 text-xs"
        disabled={fb.busy}
        onClick={fb.allow}
      >
        <KeyRound className="size-3.5" aria-hidden />
        {fb.waiting ? t('meetings.add.inviteWaiting') : t('meetings.findTime.allow')}
      </Button>
    </p>
  );
}
