import { useTranslation } from 'react-i18next';
import { APP_VERSION } from '@/lib/version';
import { cn } from '@/lib/utils';

/** The running build's version (its release tag), shown small in the sidebar and the scene HUD. */
export function AppVersion({ className }: { className?: string }) {
  const { t } = useTranslation();
  const label = t('shell.version', { version: APP_VERSION });
  return (
    <span
      title={label}
      className={cn('truncate type-micro text-muted-foreground tabular-nums', className)}
    >
      {APP_VERSION}
    </span>
  );
}
