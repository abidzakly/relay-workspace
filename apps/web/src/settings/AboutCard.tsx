import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ArrowRight } from 'lucide-react';
import { formatDay } from '@/changelog/ReleaseSheet';
import { releases } from '@/changelog/releases';
import { useWhatsNew } from '@/changelog/useWhatsNew';
import { APP_VERSION } from '@/lib/version';
import { useUiStore } from '@/store/ui';
import { SectionCard } from './SectionCard';

/** Settings → General → About: the running version, its newest release notes, and the way to the changelog. */
export function AboutCard() {
  const { t } = useTranslation();
  const lang = useUiStore((s) => s.lang);
  const latest = releases(lang)[0];
  const { unseen } = useWhatsNew();

  return (
    <SectionCard id="about" title="About" description={t('settings.descriptions.about')}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-8 gap-y-2 text-sm">
        <dt className="type-micro text-muted-foreground">{t('settings.about.version')}</dt>
        <dd className="font-mono tabular-nums">{latest?.version ?? APP_VERSION}</dd>
        <dt className="type-micro text-muted-foreground">{t('settings.about.build')}</dt>
        <dd className="font-mono tabular-nums">{APP_VERSION}</dd>
        <dt className="type-micro text-muted-foreground">{t('settings.about.edition')}</dt>
        <dd>{latest?.edition ?? t('settings.about.editionPersonal')}</dd>
      </dl>
      {latest ? (
        <Link
          to={`/changelog#${latest.version}`}
          className="group mt-5 block rounded-surface border border-hairline bg-background/60 p-4 transition-colors hover:border-foreground"
        >
          <span className="flex flex-wrap items-baseline justify-between gap-2 type-micro text-muted-foreground">
            <span>{t('settings.about.latest')}</span>
            <time dateTime={latest.date}>{formatDay(latest.date, lang)}</time>
          </span>
          <span className="mt-1.5 block type-accent text-2xl leading-tight">{latest.headline}</span>
          <span className="arrow-link mt-3 text-xs font-medium">
            {t('settings.about.open')}
            <ArrowRight aria-hidden className="size-3.5" />
          </span>
          {unseen.length ? (
            <span className="mt-2 flex items-center gap-1.5 text-xs text-emphasis">
              <span aria-hidden className="size-1.5 rounded-full bg-emphasis" />
              {t('settings.about.unseen', { count: unseen.length })}
            </span>
          ) : null}
        </Link>
      ) : null}
    </SectionCard>
  );
}
