import { GitMerge, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { SessionStackLink } from '@relay/shared';
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/api';
import { useRemoveStackLink, useRetryStackLink } from '@/lib/workflowApi';

/** A session that waits for a card started before it: rebased once that card's branch is pushed. */
export function StackLinkItem({ link }: { link: SessionStackLink }) {
  const { t } = useTranslation();
  const retry = useRetryStackLink();
  const remove = useRemoveStackLink();
  const busy = retry.isPending || remove.isPending;
  const error = retry.error ?? remove.error;
  const branch = link.parentBranch;
  return (
    <div className="grid gap-1 rounded-lg border px-3 py-2 text-xs">
      <div className="flex min-w-0 items-start gap-2">
        <GitMerge className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <div className="grid min-w-0 flex-1">
          <span className="truncate font-medium" title={link.childTitle}>
            {link.childTitle}
          </span>
          <span className="truncate text-muted-foreground" title={branch}>
            {t('cockpit.queue.link.before', { title: link.parentTitle })}
          </span>
        </div>
        <button
          type="button"
          aria-label={t('cockpit.queue.link.remove', { title: link.parentTitle })}
          title={
            link.state === 'rebased'
              ? t('cockpit.queue.dismiss')
              : t('cockpit.queue.link.removeTitle')
          }
          disabled={busy}
          onClick={() => remove.mutate(link.id)}
          className="shrink-0 text-muted-foreground hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>
      {link.state === 'waiting' && (
        <span className="text-muted-foreground">{t('cockpit.queue.link.waiting', { branch })}</span>
      )}
      {link.state === 'rebased' && (
        <span className="text-muted-foreground">{t('cockpit.queue.link.rebased', { branch })}</span>
      )}
      {link.state === 'failed' && (
        <>
          <p role="alert" className="text-destructive">
            {t('cockpit.queue.link.failed', { branch })} {link.error}
          </p>
          <div>
            <Button
              size="sm"
              variant="outline"
              className="h-6 px-2 text-xs"
              disabled={busy}
              onClick={() => retry.mutate(link.id)}
            >
              {t('cockpit.queue.tryAgain')}
            </Button>
          </div>
        </>
      )}
      <Link
        to={`/cockpit?session=${encodeURIComponent(link.childSessionId)}&ws=${encodeURIComponent(link.childWorkspaceId)}`}
        className="text-primary-ink underline underline-offset-4"
      >
        {t('cockpit.queue.link.open')}
      </Link>
      {error && <p className="text-destructive">{describeError(error)}</p>}
    </div>
  );
}
