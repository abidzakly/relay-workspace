import { useTranslation } from 'react-i18next';
import {
  LoadBar,
  LoadStage,
  rise,
  Skeleton,
  SkeletonLines,
  type LoadStep,
} from '@/components/loading';

/** The three cards of the fanned stack: back, middle, front. */
const FAN = [
  { rotate: -6, x: -18, y: 10, opacity: 0.45 },
  { rotate: 3.5, x: 14, y: 5, opacity: 0.7 },
  { rotate: 0, x: 0, y: 0, opacity: 1 },
];

/**
 * The deck being built. One request that can take about a minute the first time (the AI triages every card and
 * writes the quiz), so the wait tells its story step by step over a fanned stack of cards still being dealt.
 */
export function DeckLoading() {
  const { t } = useTranslation();
  const steps: LoadStep[] = [
    { at: 0, text: t('deck.loading.diff') },
    { at: 3, text: t('deck.loading.cards') },
    { at: 10, text: t('deck.loading.triage') },
    { at: 25, text: t('deck.loading.quiz') },
    { at: 45, text: t('deck.loading.shuffle') },
    { at: 70, text: t('deck.loading.long') },
  ];
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="relative grid min-h-[60dvh] place-items-center content-center gap-8 px-4"
    >
      <LoadBar loading tau={25} edge="top" />
      <div aria-hidden className="ld-rise relative h-56 w-full max-w-sm" style={rise(0)}>
        {FAN.map((c, i) => (
          <div
            key={i}
            className="absolute inset-0 grid content-start gap-3 rounded-surface border border-hairline bg-card p-5 shadow-rest"
            style={{
              transform: `translate(${c.x}px, ${c.y}px) rotate(${c.rotate}deg)`,
              opacity: c.opacity,
            }}
          >
            {i === FAN.length - 1 && (
              <>
                <div className="flex items-center justify-between">
                  <Skeleton className="h-3 w-24" />
                  <Skeleton className="h-5 w-16 rounded-full" />
                </div>
                <Skeleton className="h-5 w-3/4" />
                <SkeletonLines count={4} />
                <div className="mt-2 flex gap-2">
                  <Skeleton className="h-8 flex-1 rounded-lg" />
                  <Skeleton className="h-8 flex-1 rounded-lg" />
                </div>
              </>
            )}
          </div>
        ))}
      </div>
      <div className="ld-rise grid justify-items-center gap-1 text-center" style={rise(1)}>
        <LoadStage steps={steps} captionClassName="ld-caption text-base" />
        <p className="text-xs text-muted-foreground">{t('deck.loading.note')}</p>
      </div>
    </div>
  );
}
