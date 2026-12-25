import { animate, motion, useMotionValue, useMotionValueEvent } from 'motion/react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CiEstimates, CiPipelineDetail } from '@relay/shared';
import { BASE, Gem, GlassGradients, Mote, SealBurst, prism } from '@/components/glass/parts';
import { vibrate } from '@/lib/haptics';
import { SPRING } from '@/lib/motion/presets';
import { playSound } from '@/lib/sound/engine';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';
import {
  clock,
  forgeOf,
  jobState,
  type ForgeJob,
  type ForgeStage,
  type JobState,
} from './forgeModel';

const W = 760;
const H = 286;
const CX = W / 2;
const RULE = 300;
const MOTES = 26;
const TRACK_Y = 244;
const TRACK_L = 70;
const TRACK_R = W - 70;

/** One second, while anything moves: elapsed times and progress run between GitLab reads, not in jumps. */
function useTicker(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [on]);
  return now;
}

/**
 * A pipeline as a forge. The big crystal is the whole run: it grows as jobs finish against their usual time on this ref,
 * grains stream in while anything works, a failure cracks it and a success watched live seals it. Under it, the stages
 * sit on one track: passed ones inked, the working one breathing, light running toward the next. Below, every job is a
 * small crystal of its own, growing to its usual time, with its clock; a press opens its log and actions. Last, the run
 * as a timeline. The words list and the job names always say the same as the picture.
 */
export function PipelineForge({
  detail,
  estimates,
  jobId,
  onPickJob,
}: {
  detail: CiPipelineDetail;
  estimates: CiEstimates | undefined;
  jobId: number | null;
  onPickJob: (id: number | null) => void;
}) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const { pipeline } = detail;
  const moving = ['running', 'pending', 'created', 'preparing', 'waiting_for_resource'].includes(
    pipeline.status,
  );
  const now = useTicker(moving);
  const forge = useMemo(
    () => forgeOf(detail.stages, estimates, now),
    [detail.stages, estimates, now],
  );
  const failed = pipeline.status === 'failed';
  const sealed = pipeline.status === 'success';
  const target = sealed ? 1 : forge.progress;
  const working = forge.running.length > 0;

  const uid = useId();
  const glowId = `${uid}-glow`;
  const haloId = `${uid}-halo`;
  const allId = `${uid}-all`;
  const growth = useMotionValue(target);
  const flash = useMotionValue(0);
  const stream = useMotionValue(working ? 1 : 0);
  const motes = useMotionValue(0);
  const [pct, setPct] = useState(Math.round(target * 100));
  useMotionValueEvent(growth, 'change', (g) => setPct(Math.round(g * 100)));

  useEffect(() => {
    const c = animate(growth, target, reduced ? { duration: 0 } : SPRING.windup);
    return () => c.stop();
  }, [target, reduced, growth]);

  useEffect(() => {
    const fade = animate(stream, working && !reduced ? 1 : 0, { duration: 0.4 });
    if (!working || reduced) return () => fade.stop();
    const loop = animate(motes, [0, 1], { duration: 6, repeat: Infinity, ease: 'linear' });
    return () => {
      fade.stop();
      loop.stop();
    };
  }, [working, reduced, stream, motes]);

  // The seal only for a run that finishes in front of you.
  const lastStatus = useRef(pipeline.status);
  const [burst, setBurst] = useState(0);
  useEffect(() => {
    const was = lastStatus.current;
    lastStatus.current = pipeline.status;
    if (was === pipeline.status) return;
    if (pipeline.status === 'success') {
      if (!reduced) {
        setBurst((n) => n + 1);
        void animate(flash, [0, 0.65, 0], { duration: 0.6, times: [0, 0.12, 1] });
      }
      playSound('pop');
      vibrate('burst');
    } else if (pipeline.status === 'failed') {
      vibrate('event');
    }
  }, [pipeline.status, reduced, flash]);

  const shape = prism(CX, 64, 150);
  const n = forge.stages.length;
  const xOf = (i: number) => (n <= 1 ? CX : TRACK_L + ((TRACK_R - TRACK_L) * i) / (n - 1));
  const here = forge.stages[forge.current];
  const ariaLabel = sealed
    ? t('pipelines.forge.ariaDone', { id: pipeline.id })
    : failed
      ? t('pipelines.forge.ariaFailed', { stage: here?.name ?? '' })
      : t('pipelines.forge.ariaProgress', { pct, stage: here?.name ?? '' });

  return (
    <div className="grid gap-6">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mx-auto block h-auto w-full max-w-4xl overflow-visible select-none"
        role="img"
        aria-label={ariaLabel}
      >
        <defs>
          <GlassGradients glowId={glowId} haloId={haloId} />
          <clipPath id={allId}>
            <path d={shape.outline} />
          </clipPath>
        </defs>

        {/* HUD: where it stands, the counter, and what is left */}
        <text
          x={TRACK_L - 30}
          y={28}
          className="fill-muted-foreground text-micro font-semibold uppercase"
        >
          {t('pipelines.forge.stagesHud', {
            done: forge.stages.filter((s) => s.state === 'done').length,
            total: n,
          })}
        </text>
        <text
          x={TRACK_L - 30}
          y={50}
          className={cn('font-mono text-sm', failed ? 'fill-destructive' : 'fill-foreground')}
        >
          {forge.running.length > 0
            ? t('pipelines.forge.runningNow', { count: forge.running.length })
            : ''}
        </text>
        <text
          x={TRACK_R + 30}
          y={44}
          textAnchor="end"
          className={cn('font-mono', failed ? 'fill-destructive' : 'fill-foreground')}
          fontSize={40}
          letterSpacing={-1.5}
        >
          {String(pct).padStart(3, '0')}
        </text>
        <text
          x={TRACK_R + 30}
          y={64}
          textAnchor="end"
          className="fill-muted-foreground text-micro font-semibold uppercase"
        >
          {sealed
            ? t('pipelines.forge.sealed')
            : failed
              ? t('pipelines.forge.cracked')
              : forge.eta !== null && moving
                ? t('pipelines.forge.eta', { time: clock(forge.eta) })
                : moving
                  ? t('pipelines.forge.noEta')
                  : ''}
        </text>

        <motion.ellipse
          cx={CX}
          cy={BASE}
          rx={150}
          ry={16}
          fill={`url(#${haloId})`}
          initial={false}
          animate={{ opacity: failed ? 0.15 : target * 0.9 }}
        />
        <line x1={TRACK_L} x2={TRACK_R} y1={BASE} y2={BASE} className="stroke-foreground/20" />
        {[-1, 1].map((side) => (
          <motion.line
            key={side}
            x1={CX}
            y1={BASE}
            y2={BASE}
            className={failed ? 'stroke-destructive' : 'stroke-foreground'}
            strokeWidth={1.5}
            initial={false}
            animate={{ x2: CX + side * target * RULE }}
            transition={reduced ? { duration: 0 } : SPRING.windup}
          />
        ))}

        {working &&
          !reduced &&
          [0, 1, 2].map((i) => (
            <motion.ellipse
              key={`ring-${i}`}
              cx={CX}
              cy={BASE}
              fill="none"
              className="stroke-foreground/30"
              initial={{ rx: 8, ry: 2, opacity: 0.6 }}
              animate={{ rx: 200, ry: 16, opacity: 0 }}
              transition={{ duration: 2.6, repeat: Infinity, delay: i * 0.85, ease: 'easeOut' }}
            />
          ))}

        <motion.g
          initial={false}
          animate={{ opacity: failed || pipeline.status === 'canceled' ? 0.6 : 1 }}
          transition={{ duration: 0.3 }}
        >
          <Gem shape={shape} growth={growth} flash={flash} cracked={failed} glowId={glowId} />
        </motion.g>
        {!reduced &&
          Array.from({ length: MOTES }, (_, i) => (
            <Mote key={i} i={i} clock={motes} growth={growth} stream={stream} shape={shape} />
          ))}
        {burst > 0 && <SealBurst key={`burst-${burst}`} shapes={[shape]} clip={allId} cx={CX} />}

        {/* the stage track */}
        <line
          x1={TRACK_L}
          x2={TRACK_R}
          y1={TRACK_Y}
          y2={TRACK_Y}
          className="stroke-foreground/15"
          strokeDasharray="2 5"
        />
        {forge.stages.slice(0, -1).map((s, i) => {
          const next = forge.stages[i + 1]!;
          const inked = s.state === 'done';
          const flowing = s.state === 'running' || (inked && next.state === 'running');
          return (
            <g key={`link-${s.name}`}>
              <motion.line
                x1={xOf(i)}
                y1={TRACK_Y}
                y2={TRACK_Y}
                className={s.state === 'failed' ? 'stroke-destructive' : 'stroke-foreground'}
                strokeWidth={1.5}
                initial={false}
                animate={{ x2: xOf(i) + (xOf(i + 1) - xOf(i)) * (inked ? 1 : s.progress) }}
                transition={reduced ? { duration: 0 } : { duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
              />
              {flowing && !reduced && (
                <motion.circle
                  r={3}
                  cy={TRACK_Y}
                  className="fill-terracotta"
                  initial={{ cx: xOf(i), opacity: 0 }}
                  animate={{ cx: [xOf(i), xOf(i + 1)], opacity: [0, 1, 1, 0] }}
                  transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
                />
              )}
            </g>
          );
        })}
        {forge.stages.map((s, i) => (
          <StageNode
            key={s.name}
            stage={s}
            x={xOf(i)}
            current={i === forge.current}
            reduced={reduced}
          />
        ))}
      </svg>

      <ol className="sr-only" aria-label={t('pipelines.forge.wordsLabel')}>
        {forge.stages.map((s) => (
          <li key={s.name}>
            {s.name}: {t(`pipelines.forge.state.${s.state}`)}
          </li>
        ))}
      </ol>

      <JobField forge={forge.stages} jobId={jobId} onPickJob={onPickJob} reduced={reduced} />
      <Timeline detail={detail} now={now} jobId={jobId} onPickJob={onPickJob} />
    </div>
  );
}

function StageNode({
  stage,
  x,
  current,
  reduced,
}: {
  stage: ForgeStage;
  x: number;
  current: boolean;
  reduced: boolean;
}) {
  const s = 7;
  const fill =
    stage.state === 'failed'
      ? 'fill-destructive'
      : stage.state === 'done'
        ? 'fill-foreground'
        : stage.state === 'running'
          ? 'fill-terracotta'
          : 'fill-background stroke-foreground/40';
  return (
    <g>
      {stage.state === 'running' && !reduced && (
        <motion.circle
          cx={x}
          cy={TRACK_Y}
          fill="none"
          className="stroke-terracotta"
          initial={{ r: 6, opacity: 0.7 }}
          animate={{ r: 18, opacity: 0 }}
          transition={{ duration: 1.6, repeat: Infinity, ease: 'easeOut' }}
        />
      )}
      <rect
        x={x - s}
        y={TRACK_Y - s}
        width={s * 2}
        height={s * 2}
        transform={`rotate(45 ${x} ${TRACK_Y})`}
        className={cn(fill, '[stroke-width:1]')}
      />
      <text
        x={x}
        y={TRACK_Y + 28}
        textAnchor="middle"
        className={cn(
          'text-micro font-semibold uppercase',
          stage.state === 'failed'
            ? 'fill-destructive'
            : current
              ? 'fill-foreground'
              : 'fill-muted-foreground',
        )}
      >
        {stage.name.length > 14 ? `${stage.name.slice(0, 13)}…` : stage.name}
      </text>
    </g>
  );
}

/** Every job as a small crystal of its own, column by stage. */
function JobField({
  forge,
  jobId,
  onPickJob,
  reduced,
}: {
  forge: ForgeStage[];
  jobId: number | null;
  onPickJob: (id: number | null) => void;
  reduced: boolean;
}) {
  const { t } = useTranslation();
  return (
    <ol className="ci-forge" aria-label={t('pipelines.forge.jobsLabel')}>
      {forge.map((s) => (
        <li key={s.name} className="ci-forge-stage" data-state={s.state}>
          <p className="type-micro flex items-center justify-between gap-2">
            <span className="truncate">{s.name}</span>
            <span className="font-mono text-muted-foreground">{Math.round(s.progress * 100)}%</span>
          </p>
          <ul className="grid gap-2">
            {s.jobs.map((j) => (
              <li key={j.job.id}>
                <JobCrystal
                  j={j}
                  picked={j.job.id === jobId}
                  reduced={reduced}
                  onClick={() => onPickJob(j.job.id === jobId ? null : j.job.id)}
                />
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

const MINI = prism(30, 26, 74);

function JobCrystal({
  j,
  picked,
  reduced,
  onClick,
}: {
  j: ForgeJob;
  picked: boolean;
  reduced: boolean;
  onClick: () => void;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const growth = useMotionValue(j.progress);
  const flash = useMotionValue(0);
  useEffect(() => {
    const c = animate(growth, j.progress, reduced ? { duration: 0 } : SPRING.windup);
    return () => c.stop();
  }, [j.progress, reduced, growth]);
  // A job that just finished flares once.
  const last = useRef<JobState>(j.state);
  useEffect(() => {
    const was = last.current;
    last.current = j.state;
    if (was === 'running' && j.state === 'done' && !reduced) {
      void animate(flash, [0, 0.7, 0], { duration: 0.5, times: [0, 0.15, 1] });
    }
  }, [j.state, reduced, flash]);

  const time =
    j.elapsed !== null
      ? j.usual !== null && j.state === 'running'
        ? `${clock(j.elapsed)} / ~${clock(j.usual)}`
        : clock(j.elapsed)
      : j.usual !== null
        ? `~${clock(j.usual)}`
        : '';
  return (
    <button
      type="button"
      className="ci-forge-job"
      data-state={j.state}
      data-picked={picked}
      aria-pressed={picked}
      onClick={onClick}
    >
      <svg viewBox="0 64 60 92" className="h-14 w-9 shrink-0 overflow-visible" aria-hidden>
        <defs>
          <GlassGradients glowId={`${uid}-g`} haloId={`${uid}-h`} />
        </defs>
        {j.state === 'running' && !reduced && (
          <motion.ellipse
            cx={30}
            cy={BASE}
            fill="none"
            className="stroke-terracotta"
            initial={{ rx: 4, ry: 1, opacity: 0.7 }}
            animate={{ rx: 28, ry: 4, opacity: 0 }}
            transition={{ duration: 1.6, repeat: Infinity, ease: 'easeOut' }}
          />
        )}
        <line x1={2} x2={58} y1={BASE} y2={BASE} className="stroke-foreground/25" />
        <g
          opacity={
            j.state === 'manual' || j.state === 'skipped' || j.state === 'canceled' ? 0.45 : 1
          }
        >
          <Gem
            shape={MINI}
            growth={growth}
            flash={flash}
            cracked={j.state === 'failed'}
            glowId={`${uid}-g`}
          />
        </g>
      </svg>
      <span className="grid min-w-0 text-left">
        <span className="truncate text-sm font-medium" title={j.job.name}>
          {j.job.name}
        </span>
        <span
          className={cn(
            'truncate text-xs',
            j.state === 'failed' ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {t(`pipelines.forge.state.${j.state}`)}
          {time ? ` · ${time}` : ''}
          {j.job.allowFailure ? ` · ${t('pipelines.detail.allowFailure')}` : ''}
        </span>
        <span className="ci-forge-bar" aria-hidden>
          <span style={{ transform: `scaleX(${j.progress})` }} />
        </span>
      </span>
    </button>
  );
}

/** The run as a timeline: one bar per job, from when it started to when it ended (or now). */
function Timeline({
  detail,
  now,
  jobId,
  onPickJob,
}: {
  detail: CiPipelineDetail;
  now: number;
  jobId: number | null;
  onPickJob: (id: number | null) => void;
}) {
  const { t } = useTranslation();
  const jobs = detail.stages.flatMap((s) => s.jobs).filter((j) => j.startedAt);
  if (jobs.length === 0) return null;
  const startOf = (iso: string | null) => (iso ? Date.parse(iso) : NaN);
  const t0 = Math.min(...jobs.map((j) => startOf(j.startedAt)));
  const t1 = Math.max(...jobs.map((j) => (j.finishedAt ? startOf(j.finishedAt) : now)), t0 + 1000);
  const span = t1 - t0;
  return (
    <section className="grid gap-2" aria-label={t('pipelines.forge.timelineLabel')}>
      <p className="type-micro flex justify-between">
        <span>{t('pipelines.forge.timeline')}</span>
        <span className="font-mono text-muted-foreground">{clock(span / 1000)}</span>
      </p>
      <ul className="ci-gantt">
        {jobs.map((j) => {
          const a = startOf(j.startedAt);
          const b = j.finishedAt ? startOf(j.finishedAt) : now;
          const state = jobState(j);
          return (
            <li key={j.id}>
              <button
                type="button"
                className="ci-gantt-row"
                data-picked={j.id === jobId}
                onClick={() => onPickJob(j.id === jobId ? null : j.id)}
              >
                <span className="truncate text-xs" title={j.name}>
                  {j.name}
                </span>
                <span className="ci-gantt-track">
                  <span
                    className="ci-gantt-bar"
                    data-state={state}
                    style={{
                      left: `${((a - t0) / span) * 100}%`,
                      width: `${Math.max(0.6, ((b - a) / span) * 100)}%`,
                    }}
                  />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
