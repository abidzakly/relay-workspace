import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useWhatsNew } from '@/changelog/useWhatsNew';
import { APP_VERSION } from '@/lib/version';
import { cn } from '@/lib/utils';

/**
 * The running build's version (its release tag), shown small in the sidebar and the scene HUD. It opens the changelog,
 * and carries a dot while there are release notes this browser has not read.
 */
export function AppVersion({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { unseen } = useWhatsNew();
  const fresh = unseen.length > 0;
  const label = fresh
    ? t('changelog.badgeNew', { version: APP_VERSION })
    : t('changelog.badge', { version: APP_VERSION });
  return (
    <Link
      to="/changelog"
      title={label}
      aria-label={label}
      className={cn(
        'relative inline-flex min-w-0 items-center gap-1.5 rounded-control type-micro text-muted-foreground tabular-nums underline-offset-4 transition-colors hover:text-foreground hover:underline',
        className,
      )}
    >
      <span className="truncate">{APP_VERSION}</span>
      {fresh ? (
        <span aria-hidden className="relative flex size-1.5 shrink-0">
          <span className="absolute inset-0 animate-ping rounded-full bg-emphasis opacity-60 motion-reduce:hidden" />
          <span className="relative size-1.5 rounded-full bg-emphasis" />
        </span>
      ) : null}
    </Link>
  );
}
