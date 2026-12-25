import { useMemo } from 'react';
import { cn } from '@/lib/utils';
import { H, inkArt, W } from './inkArt';
import { rng, type Skin } from './skin';

/** Staggers the pen drawing each stroke in turn. */
const delay = (i: number) => ({ animationDelay: `${i * 110}ms` });

/**
 * A card's open threads as an editor's red-pen marks in its corner. Decoration only: the card's text says how many
 * threads are open.
 */
export function InkMarks({
  level,
  seed,
  compact,
}: {
  level: Skin['marks'];
  seed: string;
  compact?: boolean;
}) {
  const art = useMemo(() => inkArt(level, rng(`${seed}:ink`)), [level, seed]);
  if (!level) return null;
  // Lane cards crop to the top-right corner at full scale, so the marks keep their weight on a small card.
  const vb = compact ? [W - 176, 0, 176, 96] : [0, 0, W, H];
  return (
    <svg
      key={level}
      viewBox={vb.join(' ')}
      className={cn('ibx-ink absolute top-0 right-0', compact ? 'h-24 w-44' : 'h-40 w-75')}
    >
      {art.strokes.map((s, i) => (
        <g key={i}>
          <path
            d={s.d}
            pathLength={1}
            className="ibx-draw"
            style={{ strokeWidth: s.width, ...delay(i) }}
          />
          {/* A second, thinner pass: the pen's pressure never stays even. */}
          <path
            d={s.d}
            className="ibx-ink-press"
            transform="translate(0.4 0.3)"
            style={{ strokeWidth: s.width * 0.45 }}
          />
        </g>
      ))}
      {art.glyphs.map((g, i) => (
        <text
          key={i}
          x={g.x}
          y={g.y}
          fontSize={g.size}
          className="ibx-ink-glyph"
          transform={`rotate(${g.tilt.toFixed(1)} ${g.x} ${g.y})`}
          style={delay(art.strokes.length + i)}
        >
          {g.text}
        </text>
      ))}
    </svg>
  );
}
