import { ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Stage } from './Stage';

/** The tile on top of Settings → Appearance: a small live slice of the lab's stage, and the way in. */
export function LabHero() {
  const { t } = useTranslation();
  return (
    <div className="grid overflow-hidden rounded-2xl border border-border sm:grid-cols-[1.4fr_1fr]">
      <div
        role="img"
        aria-label={t('appearanceLab.heroStage')}
        className="relative h-40 sm:h-auto sm:min-h-40"
      >
        <Stage backdrop="scene" mini />
        <div className="absolute inset-0 grid place-items-center">
          <span className="glass inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm">
            <span className="size-2 rounded-full bg-success" />
            {t('appearanceLab.glass.pillText')}
          </span>
        </div>
      </div>
      <div className="grid content-center gap-2 p-4">
        <p className="font-serif text-xl leading-tight">{t('appearanceLab.heroTitle')}</p>
        <p className="text-xs text-muted-foreground">{t('appearanceLab.heroHint')}</p>
        <Link
          to="/appearance"
          className="tactile mt-1 inline-flex h-9 w-fit items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t('appearanceLab.open')}
          <ArrowRight className="size-4" />
        </Link>
      </div>
    </div>
  );
}
