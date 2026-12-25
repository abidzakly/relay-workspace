import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';

/** What sits behind the glass in the lab. */
export type Backdrop = 'scene' | 'text' | 'vivid' | 'plain';

export const BACKDROPS: readonly Backdrop[] = ['scene', 'text', 'vivid', 'plain'];

/** A slow drift, so the glass is seen over moving content. Still when the OS or Lightweight mode asks. */
function Drift({
  still,
  x,
  y,
  seconds,
  className,
  children,
}: {
  still: boolean;
  x: number;
  y: number;
  seconds: number;
  className?: string;
  children: ReactNode;
}) {
  if (still) return <div className={className}>{children}</div>;
  return (
    <motion.div
      className={className}
      animate={{ x: [0, x, 0], y: [0, y, 0] }}
      transition={{ duration: seconds, repeat: Infinity, ease: 'easeInOut' }}
    >
      {children}
    </motion.div>
  );
}

const CARD_TINT = [
  'bg-river',
  'bg-moss',
  'bg-plum',
  'bg-terracotta',
  'bg-sea',
  'bg-olive',
  'bg-rosewood',
];

/** A mock Relay board: colour fields, a KPI ribbon and three columns of cards. */
function Scene({ still }: { still: boolean }) {
  const { t } = useTranslation();
  const cards = (['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'] as const).map((k) =>
    t(`appearanceLab.scene.cards.${k}`),
  );
  const columns = [
    { title: t('appearanceLab.scene.todo'), cards: [0, 3, 6, 2, 5, 1] },
    { title: t('appearanceLab.scene.doing'), cards: [1, 4, 0, 6, 3] },
    { title: t('appearanceLab.scene.qa'), cards: [2, 5, 0, 4, 1, 6] },
  ];
  const kpis = [
    { label: t('appearanceLab.scene.kpi'), value: '68%', bar: 'w-[68%] bg-success' },
    { label: t('appearanceLab.scene.mrs'), value: '12', bar: 'w-[40%] bg-river' },
    { label: t('appearanceLab.scene.builds'), value: '5', bar: 'w-[25%] bg-terracotta' },
  ];
  return (
    <>
      <Drift still={still} x={60} y={-30} seconds={26} className="absolute inset-0">
        <div className="absolute top-[8%] left-[10%] size-[42vmax] rounded-full bg-terracotta/25 blur-3xl" />
        <div className="absolute right-[5%] bottom-[5%] size-[38vmax] rounded-full bg-river/25 blur-3xl" />
        <div className="absolute top-[40%] left-[45%] size-[26vmax] rounded-full bg-plum/20 blur-3xl" />
      </Drift>
      <Drift
        still={still}
        x={-48}
        y={-24}
        seconds={34}
        className="absolute inset-x-[4%] top-[6%] grid gap-6"
      >
        <div className="grid grid-cols-3 gap-4">
          {kpis.map((k) => (
            <div key={k.label} className="grid gap-2 rounded-2xl border border-border bg-card p-4">
              <span className="text-xs text-muted-foreground">{k.label}</span>
              <span className="font-serif text-3xl">{k.value}</span>
              <span className="h-1.5 rounded-full bg-muted">
                <span className={cn('block h-full rounded-full', k.bar)} />
              </span>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-4">
          {columns.map((col) => (
            <div key={col.title} className="grid content-start gap-3">
              <span className="type-micro text-muted-foreground">{col.title}</span>
              {col.cards.map((i, n) => (
                <div
                  key={`${col.title}-${n}`}
                  className="grid gap-2 rounded-xl border border-border bg-card p-3 shadow-sm"
                >
                  <span className="flex items-center gap-2">
                    <span className={cn('size-2.5 rounded-full', CARD_TINT[(i + n) % 7])} />
                    <span className="text-sm font-medium">{cards[i]}</span>
                  </span>
                  <span className="flex items-center justify-between">
                    <span className="h-1.5 w-1/2 rounded-full bg-muted" />
                    <span className="flex -space-x-1.5">
                      <span className="size-5 rounded-full border-2 border-card bg-sea" />
                      <span className="size-5 rounded-full border-2 border-card bg-olive" />
                    </span>
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </Drift>
    </>
  );
}

/** Dense prose, the hardest thing to read through glass. */
function Busy({ still }: { still: boolean }) {
  const { t } = useTranslation();
  const body = (['p1', 'p2', 'p3'] as const).map((k) => t(`appearanceLab.busy.body.${k}`));
  return (
    <Drift
      still={still}
      x={0}
      y={-60}
      seconds={40}
      className="absolute inset-x-[6%] top-[5%] h-[115%] columns-1 gap-10 [column-fill:auto] sm:columns-2 lg:columns-3"
    >
      <h2 className="mb-4 font-serif text-4xl">{t('appearanceLab.busy.title')}</h2>
      {Array.from({ length: 10 }, (_, round) => round).flatMap((round) =>
        body.map((p, i) => (
          <p key={`${round}-${i}`} className="mb-4 text-[15px] leading-relaxed">
            {p}
          </p>
        )),
      )}
    </Drift>
  );
}

/** Strong colour fields moving under the glass. */
function Vivid({ still }: { still: boolean }) {
  const blobs = [
    'top-[-10%] left-[-5%] size-[55vmax] bg-[oklch(0.72_0.19_30)]',
    'top-[20%] right-[-10%] size-[50vmax] bg-[oklch(0.7_0.17_250)]',
    'bottom-[-20%] left-[25%] size-[50vmax] bg-[oklch(0.8_0.17_140)]',
    'top-[35%] left-[35%] size-[30vmax] bg-[oklch(0.68_0.22_330)]',
  ];
  return (
    <>
      {blobs.map((b, i) => (
        <Drift
          key={b}
          still={still}
          x={i % 2 ? -90 : 90}
          y={i < 2 ? 70 : -70}
          seconds={18 + i * 5}
          className="absolute inset-0"
        >
          <div className={cn('absolute rounded-full opacity-80 blur-3xl', b)} />
        </Drift>
      ))}
    </>
  );
}

/** The bare page: the background and its faint column rules. */
function Plain() {
  return (
    <div className="absolute inset-0 grid grid-cols-4 px-4 lg:grid-cols-12" aria-hidden>
      {Array.from({ length: 12 }, (_, i) => (
        <span
          key={i}
          className={cn('border-r border-[var(--grid-line)]', i >= 4 && 'hidden lg:block')}
        />
      ))}
    </div>
  );
}

/**
 * The lab's full-bleed backdrop. Fills its positioned parent. `mini` draws it at half size, for the tile in
 * Settings → Appearance.
 */
export function Stage({ backdrop, mini = false }: { backdrop: Backdrop; mini?: boolean }) {
  const still = useReducedMotion();
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden bg-background">
      <div
        className={cn(
          'absolute top-0 left-0 text-foreground select-none',
          mini ? 'h-[250%] w-[250%] origin-top-left scale-[0.4]' : 'inset-0',
        )}
      >
        {backdrop === 'scene' ? (
          <Scene still={still} />
        ) : backdrop === 'text' ? (
          <Busy still={still} />
        ) : backdrop === 'vivid' ? (
          <Vivid still={still} />
        ) : (
          <Plain />
        )}
      </div>
    </div>
  );
}
