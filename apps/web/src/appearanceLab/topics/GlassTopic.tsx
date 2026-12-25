import { Bell } from 'lucide-react';
import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { bendsBackdrop } from '@/components/liquid/bends';
import { SPRING } from '@/lib/motion/presets';
import { TopicHead } from '../parts';

/** The Glass topic's panel: what the glass is. The specimens themselves sit on the stage (`GlassSpecimens`). */
export function GlassTopic() {
  const { t } = useTranslation();
  return (
    <div className="grid gap-3">
      <TopicHead intro={t('appearanceLab.glass.intro')} />
      <p className="text-xs text-muted-foreground">
        {bendsBackdrop() ? t('appearanceLab.glass.lens') : t('appearanceLab.glass.noLens')}
      </p>
    </div>
  );
}

const rise = (i: number) => ({
  initial: { opacity: 0, y: 16, scale: 0.97 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: 8 },
  transition: { ...SPRING.settle, delay: i * 0.04 },
});

/** One specimen on the stage: its name above, the glass below. */
function Specimen({ i, name, children }: { i: number; name: string; children: ReactNode }) {
  return (
    <motion.div {...rise(i)} className="grid justify-items-start gap-2">
      <span className="rounded-full bg-background px-2 py-0.5 type-micro text-muted-foreground">
        {name}
      </span>
      {children}
    </motion.div>
  );
}

/** Every glass shape Relay uses, over the stage: a large panel, a card, a pill, a round button and a dock. */
export function GlassSpecimens() {
  const { t } = useTranslation();
  return (
    <div className="absolute inset-x-0 top-20 bottom-48 flex overflow-y-auto px-6 py-2 sm:pointer-events-none">
      <div className="pointer-events-auto m-auto flex flex-wrap items-center justify-center gap-x-12 gap-y-8">
        <Specimen i={0} name={t('appearanceLab.glass.panel')}>
          <div className="glass grid w-80 max-w-full gap-1.5 rounded-3xl p-6">
            <span className="font-serif text-3xl">{t('appearanceLab.glass.panelTitle')}</span>
            <span className="text-sm text-muted-foreground">
              {t('appearanceLab.glass.panelBody')}
            </span>
            <span className="grid gap-1.5 pt-8">
              <span className="h-1.5 w-4/5 rounded-full bg-foreground/15" />
              <span className="h-1.5 w-3/5 rounded-full bg-foreground/15" />
              <span className="h-1.5 w-2/3 rounded-full bg-foreground/15" />
            </span>
          </div>
        </Specimen>
        <div className="grid gap-8">
          <Specimen i={1} name={t('appearanceLab.glass.card')}>
            <div className="glass grid w-72 gap-1 rounded-2xl p-4">
              <span className="text-sm font-medium">{t('appearanceLab.glass.cardTitle')}</span>
              <span className="text-xs text-muted-foreground">
                {t('appearanceLab.glass.cardBody')}
              </span>
            </div>
          </Specimen>
          <Specimen i={2} name={t('appearanceLab.glass.pill')}>
            <span className="glass inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm">
              <span className="size-2 rounded-full bg-success" />
              {t('appearanceLab.glass.pillText')}
            </span>
          </Specimen>
        </div>
        <div className="grid gap-8">
          <Specimen i={3} name={t('appearanceLab.glass.button')}>
            <button
              type="button"
              aria-label={t('appearanceLab.glass.buttonLabel')}
              className="glass tactile grid size-14 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Bell className="size-5" />
            </button>
          </Specimen>
          <Specimen i={4} name={t('appearanceLab.glass.dock')}>
            <span className="glass inline-flex items-center gap-2 rounded-2xl p-2">
              {['bg-river', 'bg-terracotta', 'bg-moss', 'bg-plum'].map((c) => (
                <span key={c} className={`size-9 rounded-xl ${c}`} />
              ))}
            </span>
          </Specimen>
        </div>
      </div>
    </div>
  );
}
