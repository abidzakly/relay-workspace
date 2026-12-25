import { Trans, useTranslation } from 'react-i18next';

/** Nothing waits on you: a quiet line with the serif accent, no fanfare. */
export function InboxZero() {
  const { t } = useTranslation();
  return (
    <div className="grid gap-1 rounded-surface border border-hairline bg-card px-5 py-5 shadow-rest">
      <p className="text-2xl font-semibold tracking-tight">
        <Trans
          i18nKey="mrInbox.zero.title"
          components={[<span key="a" className="type-accent" />]}
        />
      </p>
      <p className="text-sm text-muted-foreground">{t('mrInbox.zero.body')}</p>
    </div>
  );
}
