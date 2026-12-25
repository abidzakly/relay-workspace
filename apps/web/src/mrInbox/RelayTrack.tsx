import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { motion } from 'motion/react';
import type { InboxMr } from '@relay/shared';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';
import type { Verdict } from './approval';
import { JOURNEY_STAGES, type Journey, type JourneyStage } from './journey';

const W = 1000;
const H = 250;
const MID = 136;
const LEFT = 80;
const RIGHT = 920;
const THIN = 12;
const WIDE = 110;

export type Mood = 'calm' | 'draft' | 'yours' | 'blocked' | 'ready';

/** What a bead says about its MR. Shape and word carry it as well as colour (same marks as the board's river). */
export function moodOf(m: InboxMr, v: Verdict, j: Journey): Mood {
  // Same order as the lanes: your move first, then what blocks it.
  if (m.action.yours) return 'yours';
  if (j.blocker) return 'blocked';
  if (v.kind === 'approved') return 'ready';
  if (m.draft) return 'draft';
  return 'calm';
}

/** The stage an open MR stands at: the journey's current stop (a finished road parks it at Merge). */
export const stageOf = (j: Journey): JourneyStage =>
  JOURNEY_STAGES[Math.min(j.focus, JOURNEY_STAGES.length - 1)]!;

/** A stable [0, 1) number from an MR key, to vary each bead's bobbing. */
function seed(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

/**
 * Where the j-th of `count` beads sits around its station: a golden-angle spiral filling an ellipse, so a pile of MRs
 * spreads out evenly and never stacks on one spot.
 */
function seat(j: number, count: number, rx: number, ry: number): [number, number] {
  if (count <= 1) return [0, 0];
  const r = Math.sqrt((j + 0.5) / count);
  const a = j * 2.39996;
  return [Math.cos(a) * r * rx, Math.sin(a) * r * ry];
}

/** The track's edges through every station, as one closed shape, wide where MRs pile up. */
function banks(xs: number[], widths: number[]): string {
  const top = xs.map((x, i) => [x, MID - widths[i]! / 2] as const);
  const bottom = xs.map((x, i) => [x, MID + widths[i]! / 2] as const).reverse();
  const curve = (pts: (readonly [number, number])[]) =>
    pts
      .slice(1)
      .map(([x, y], i) => {
        const [px, py] = pts[i]!;
        const mx = (px + x) / 2;
        return `C${mx} ${py} ${mx} ${y} ${x} ${y}`;
      })
      .join(' ');
  const [t0x, t0y] = top[0]!;
  const [bLx, bLy] = bottom[0]!;
  return [
    `M${t0x - 50} ${t0y}`,
    `L${t0x} ${t0y}`,
    curve(top),
    `L${top.at(-1)![0] + 50} ${top.at(-1)![1]}`,
    `L${bLx + 50} ${bLy}`,
    `L${bLx} ${bLy}`,
    curve(bottom),
    `L${bottom.at(-1)![0] - 50} ${bottom.at(-1)![1]}`,
    'Z',
  ].join(' ');
}

function Bead({ mood, reduced }: { mood: Mood; reduced: boolean }) {
  if (mood === 'blocked')
    return (
      <>
        <circle r={6} className="fill-background stroke-destructive" strokeWidth={1.5} />
        <path d="M-3 -3 L3 3 M3 -3 L-3 3" className="stroke-destructive" strokeWidth={1.5} />
      </>
    );
  return (
    <>
      {mood === 'yours' && !reduced && <circle r={11} className="crystal-halo fill-warning/25" />}
      <path
        d="M0 -6 L6 0 L0 6 L-6 0 Z"
        className={cn(
          mood === 'calm' && 'fill-card stroke-foreground/70',
          mood === 'draft' && 'fill-none stroke-foreground/50',
          mood === 'yours' && 'fill-warning stroke-warning',
          mood === 'ready' && 'fill-success stroke-success',
        )}
        strokeDasharray={mood === 'draft' ? '2 2' : undefined}
        strokeWidth={1.2}
      />
    </>
  );
}

/**
 * The relay: every open MR is a bead on a track from Draft to Merge, standing at the stage it has reached. The track
 * is as wide at each station as the MRs piled there, so the bottleneck shows at once. A diamond is fine, an amber one
 * is your move, green is approved, a red ring with a cross is blocked. Click a bead to open its MR; click a station
 * to pick out its MRs in the list below.
 */
export function RelayTrack({
  items,
  verdicts,
  journeys,
  search,
  stage,
  onStage,
}: {
  items: readonly InboxMr[];
  verdicts: ReadonlyMap<InboxMr, Verdict>;
  journeys: ReadonlyMap<InboxMr, Journey>;
  search: string;
  stage: JourneyStage | null;
  onStage: (s: JourneyStage | null) => void;
}) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const navigate = useNavigate();
  const [hover, setHover] = useState<JourneyStage | null>(null);
  const open = items.filter((m) => m.state === 'opened' || m.state === 'locked');
  const at = new Map<JourneyStage, InboxMr[]>(JOURNEY_STAGES.map((s) => [s, []]));
  for (const m of open) at.get(stageOf(journeys.get(m)!))!.push(m);
  const n = JOURNEY_STAGES.length;
  const xs = JOURNEY_STAGES.map((_, i) => LEFT + (i / (n - 1)) * (RIGHT - LEFT));
  const counts = JOURNEY_STAGES.map((s) => at.get(s)!.length);
  const most = Math.max(0, ...counts);
  const widths = counts.map((c) => (most === 0 ? THIN : THIN + (c / most) * (WIDE - THIN)));
  const step = (RIGHT - LEFT) / (n - 1);
  const d = banks(xs, widths);
  const moods = open.map((m) => moodOf(m, verdicts.get(m)!, journeys.get(m)!));
  const count = (k: Mood) => moods.filter((x) => x === k).length;
  const spring = reduced ? { duration: 0 } : SPRING.settle;
  const legend: { mood: Mood; label: string }[] = [
    { mood: 'calm', label: t('mrInbox.relay.legend.calm') },
    { mood: 'yours', label: `${t('mrInbox.relay.legend.yours')} · ${count('yours')}` },
    { mood: 'ready', label: `${t('mrInbox.relay.legend.ready')} · ${count('ready')}` },
    { mood: 'blocked', label: `${t('mrInbox.relay.legend.blocked')} · ${count('blocked')}` },
  ];

  return (
    <div className="overflow-x-auto rounded-surface border border-hairline bg-card px-4 py-3 shadow-rest">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full min-w-170 overflow-visible select-none"
        role="group"
        aria-label={t('mrInbox.relay.aria', {
          count: open.length,
          list: JOURNEY_STAGES.map(
            (s, i) => `${t(`mrInbox.journey.stage.${s}`)} ${counts[i]}`,
          ).join(', '),
        })}
      >
        {/* legend: shape and word, not colour alone */}
        <g className="fill-muted-foreground text-micro font-semibold uppercase">
          {legend.map((l, i) => (
            <g key={l.mood} transform={`translate(${24 + i * 150} 21)`}>
              <g transform="scale(0.85)">
                <Bead mood={l.mood} reduced />
              </g>
              <text x={14} y={4}>
                {l.label}
              </text>
            </g>
          ))}
        </g>
        <text
          x={W - 20}
          y={30}
          textAnchor="end"
          className="fill-foreground font-mono"
          fontSize={30}
          letterSpacing={-1}
        >
          {String(open.length).padStart(3, '0')}
        </text>

        {/* the track and its lanes running through */}
        <motion.path
          initial={false}
          animate={{ d }}
          transition={spring}
          className="fill-foreground/[0.05] stroke-foreground/35"
          strokeWidth={1}
        />
        {[-0.25, 0, 0.25].map((k) => (
          <motion.path
            key={k}
            initial={false}
            animate={{
              d: `M${xs[0]! - 50} ${MID + k * widths[0]!} ${xs
                .slice(1)
                .map((x, i) => {
                  const mx = (xs[i]! + x) / 2;
                  return `C${mx} ${MID + k * widths[i]!} ${mx} ${MID + k * widths[i + 1]!} ${x} ${MID + k * widths[i + 1]!}`;
                })
                .join(' ')} L${xs[n - 1]! + 50} ${MID + k * widths[n - 1]!}`,
            }}
            transition={spring}
            fill="none"
            className={cn('stroke-foreground/20', !reduced && 'river-flow')}
            strokeDasharray="2 12"
            strokeLinecap="round"
          />
        ))}
        {/* finish line */}
        <g transform={`translate(${xs[n - 1]! + 50} ${MID})`} aria-hidden>
          {Array.from({ length: 6 }, (_, i) => (
            <rect
              key={i}
              x={i % 2 ? 0 : 4}
              y={-24 + i * 8}
              width={4}
              height={8}
              className="fill-foreground/60"
            />
          ))}
        </g>

        {/* stations */}
        {JOURNEY_STAGES.map((s, i) => {
          const x = xs[i]!;
          const on = stage === s;
          const lit = on || hover === s;
          return (
            <g
              key={s}
              role="button"
              tabIndex={0}
              aria-pressed={on}
              aria-label={t('mrInbox.relay.station', {
                stage: t(`mrInbox.journey.stage.${s}`),
                count: counts[i],
              })}
              className="cursor-pointer outline-none focus-visible:[&>rect]:stroke-ring"
              onPointerEnter={() => setHover(s)}
              onPointerLeave={() => setHover(null)}
              onClick={() => onStage(on ? null : s)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onStage(on ? null : s);
                }
              }}
            >
              <rect
                x={x - step / 2}
                y={44}
                width={step}
                height={H - 44}
                className={on ? 'fill-foreground/[0.04]' : 'fill-transparent'}
                stroke="transparent"
                strokeWidth={2}
                rx={4}
              />
              <line
                x1={x}
                x2={x}
                y1={MID - widths[i]! / 2 - 10}
                y2={MID + widths[i]! / 2 + 10}
                className={lit ? 'stroke-foreground/70' : 'stroke-foreground/15'}
                strokeDasharray="2 3"
              />
              {most > 0 && counts[i] === most && (
                <g transform={`translate(${x} ${MID - widths[i]! / 2 - 16})`}>
                  <path d="M-5 -6 L5 -6 L0 0 Z" className="fill-foreground" />
                  <text
                    y={-11}
                    textAnchor="middle"
                    className="fill-foreground text-micro font-semibold uppercase"
                  >
                    {t('mrInbox.relay.pileUp')}
                  </text>
                </g>
              )}
              <text
                x={x}
                y={H - 26}
                textAnchor="middle"
                className={cn(
                  'text-micro font-semibold uppercase',
                  lit ? 'fill-foreground' : 'fill-muted-foreground',
                )}
              >
                {`(${String(i + 1).padStart(2, '0')}) ${t(`mrInbox.journey.stage.${s}`)}`}
              </text>
              <text
                x={x}
                y={H - 6}
                textAnchor="middle"
                className="fill-foreground font-mono"
                fontSize={16}
              >
                {String(counts[i]).padStart(2, '0')}
              </text>
            </g>
          );
        })}

        {/* the runners: they stand at their stage and move on when the MR does */}
        {JOURNEY_STAGES.flatMap((s, i) =>
          at.get(s)!.map((m, j) => {
            const key = `${m.repoId}#${m.iid}`;
            const u = seed(key);
            const [dx, dy] = seat(
              j,
              at.get(s)!.length,
              Math.min(step * 0.34, 70),
              Math.max(0, widths[i]! / 2 - 9),
            );
            const x = xs[i]! + dx;
            const y = MID + dy;
            const mood = moodOf(m, verdicts.get(m)!, journeys.get(m)!);
            const dim = stage !== null && stage !== s;
            return (
              <motion.g
                key={key}
                initial={reduced ? false : { x: xs[0]! - 50, y: MID, opacity: 0 }}
                animate={{ x, y, opacity: dim ? 0.25 : 1 }}
                transition={
                  reduced
                    ? { duration: 0 }
                    : { ...SPRING.settle, delay: Math.min(0.8, 0.06 * (i + j)) }
                }
                className="cursor-pointer"
                onClick={() => navigate({ pathname: `/mrs/${m.repoId}/${m.iid}`, search })}
              >
                <g
                  className={cn(!reduced && 'river-bob')}
                  style={{ animationDelay: `${-u * 4}s`, animationDuration: `${3 + u * 2}s` }}
                >
                  <title>{`!${m.iid} ${m.title} · ${t(`mrInbox.journey.stage.${s}`)} · ${t(`mrInbox.relay.legend.${mood}`)}`}</title>
                  <circle r={12} className="fill-transparent" />
                  <Bead mood={mood} reduced={reduced} />
                </g>
              </motion.g>
            );
          }),
        )}
      </svg>
    </div>
  );
}
