import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { rng, type Skin } from './skin';
import { InkMarks } from './InkMarks';

/** The teeth of a torn bottom edge, in a 100 × 10 box stretched across the card. */
function torn(r: () => number): string {
  let p = 'M0 10L0 6';
  for (let x = 2; x <= 100; x += 2) p += `L${x} ${(3 + r() * 5).toFixed(1)}`;
  return `${p}L100 10Z`;
}

/**
 * The paper behind a card: decoration only (hidden from assistive tech, never catches the pointer). Everything it shows
 * is also said in the card's text.
 */
export function CardSkin({ skin, seed, compact }: { skin: Skin; seed: string; compact?: boolean }) {
  const { t } = useTranslation();
  const art = useMemo(() => {
    const r = rng(seed);
    return { torn: torn(r), tilt: -6 - r() * 8 };
  }, [seed]);
  return (
    <span
      aria-hidden
      className={cn('ibx-skin pointer-events-none absolute inset-0', `ibx-tone-${skin.tone}`)}
    >
      {skin.draft && <span className="ibx-skin-grid absolute inset-0" />}
      {skin.hatch && <span className={cn('absolute inset-0', `ibx-skin-${skin.hatch}`)} />}
      {skin.stale && !compact && (
        <>
          <span className="ibx-skin-aged absolute inset-0" />
          <svg viewBox="0 0 100 100" className="ibx-skin-coffee absolute -bottom-8 -left-6 size-28">
            <circle cx="50" cy="50" r="34" strokeWidth="4" strokeDasharray="70 6 40 10 90 4" />
            <circle cx="52" cy="49" r="30" strokeWidth="1.2" strokeDasharray="30 14 60 8" />
          </svg>
        </>
      )}
      {skin.tone === 'yours' && <span className="ibx-skin-glow absolute inset-0" />}
      {skin.running && <span className="ibx-skin-scan absolute inset-0" />}
      <InkMarks level={skin.marks} seed={seed} compact={compact} />
      {skin.torn && (
        <svg
          viewBox="0 0 100 10"
          preserveAspectRatio="none"
          className="ibx-skin-torn absolute inset-x-0 bottom-0 h-2.5 w-full"
        >
          <path d={art.torn} />
        </svg>
      )}
      {skin.stamp && (
        <span
          className={cn(
            'ibx-stamp absolute',
            compact ? 'right-2 bottom-2 text-[0.55rem]' : 'right-3 bottom-3 text-xs',
            `ibx-stamp-${skin.stamp}`,
          )}
          style={{ rotate: `${art.tilt}deg` }}
        >
          {t(`mrInbox.skin.stamp.${skin.stamp}`)}
        </span>
      )}
    </span>
  );
}
