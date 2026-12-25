import { ciIsActive, type CiEstimates, type CiJob, type CiStage } from '@relay/shared';

/** How a job reads in the forge. */
export type JobState =
  'done' | 'failed' | 'running' | 'waiting' | 'manual' | 'skipped' | 'canceled';

export interface ForgeJob {
  job: CiJob;
  state: JobState;
  /** 0..1. A running job is measured against its usual time on this ref, never shown finished before it is. */
  progress: number;
  /** Seconds since it started; null before it starts. */
  elapsed: number | null;
  /** Its usual time on this ref, in seconds; null when it never succeeded there. */
  usual: number | null;
}

export interface ForgeStage {
  name: string;
  jobs: ForgeJob[];
  state: JobState;
  progress: number;
}

export interface Forge {
  stages: ForgeStage[];
  /** 0..1 over every job that will run (manual jobs nobody started do not count). */
  progress: number;
  /** Seconds still to go, stage by stage (jobs of a stage run side by side); null when nothing is known. */
  eta: number | null;
  /** Index of the stage working now, else the last one reached. */
  current: number;
  running: ForgeJob[];
}

const DONE = new Set(['success']);
const FAILED = new Set(['failed']);
const WAITING = new Set(['created', 'pending', 'waiting_for_resource', 'preparing', 'scheduled']);

export function jobState(j: CiJob): JobState {
  if (DONE.has(j.status)) return 'done';
  if (FAILED.has(j.status)) return j.allowFailure ? 'done' : 'failed';
  if (j.status === 'canceled') return 'canceled';
  if (j.status === 'skipped') return 'skipped';
  if (j.status === 'manual') return 'manual';
  if (j.status === 'running') return 'running';
  if (WAITING.has(j.status) || ciIsActive(j.status)) return 'waiting';
  return 'waiting';
}

/** A job with no usual time creeps toward 0.9 over a few minutes: it moves, and never claims to be nearly done. */
function creep(elapsed: number): number {
  return 0.9 * (1 - Math.exp(-elapsed / 150));
}

export function forgeOf(
  stages: readonly CiStage[],
  estimates: CiEstimates | undefined,
  now: number,
): Forge {
  const usualOf = (name: string): number | null => estimates?.jobs[name] ?? null;
  const out: ForgeStage[] = stages.map((s) => {
    const jobs = s.jobs.map((job): ForgeJob => {
      const state = jobState(job);
      const started = job.startedAt ? Date.parse(job.startedAt) : NaN;
      const elapsed =
        state === 'running' && Number.isFinite(started)
          ? Math.max(0, (now - started) / 1000)
          : job.duration;
      const usual = usualOf(job.name);
      let progress = 0;
      if (state === 'done' || state === 'failed' || state === 'skipped' || state === 'canceled') {
        progress = 1;
      } else if (state === 'running') {
        const e = elapsed ?? 0;
        progress = usual && usual > 0 ? Math.min(0.95, e / usual) : creep(e);
      }
      return { job, state, progress, elapsed: elapsed ?? null, usual };
    });
    const counted = jobs.filter((j) => j.state !== 'manual');
    const progress =
      counted.length === 0 ? 0 : counted.reduce((a, j) => a + j.progress, 0) / counted.length;
    const state: JobState = jobs.some((j) => j.state === 'failed')
      ? 'failed'
      : jobs.some((j) => j.state === 'running')
        ? 'running'
        : counted.length > 0 && counted.every((j) => j.progress >= 1)
          ? 'done'
          : jobs.every((j) => j.state === 'manual')
            ? 'manual'
            : jobs.some((j) => j.state === 'canceled')
              ? 'canceled'
              : 'waiting';
    return { name: s.name, jobs, state, progress };
  });

  // Weighted by usual time when known, so a ten-minute build counts more than a lint.
  const all = out.flatMap((s) => s.jobs).filter((j) => j.state !== 'manual');
  const weight = (j: ForgeJob) => Math.max(5, j.usual ?? 60);
  const total = all.reduce((a, j) => a + weight(j), 0);
  const progress = total === 0 ? 0 : all.reduce((a, j) => a + weight(j) * j.progress, 0) / total;

  let eta: number | null = null;
  if (all.some((j) => j.usual !== null)) {
    eta = 0;
    for (const s of out) {
      const left = s.jobs
        .filter((j) => j.state === 'running' || j.state === 'waiting')
        .map((j) => Math.max(0, (j.usual ?? 60) - (j.state === 'running' ? (j.elapsed ?? 0) : 0)));
      eta += left.length ? Math.max(...left) : 0;
    }
  }

  const working = out.findIndex((s) => s.state === 'running' || s.state === 'failed');
  const reached = out.reduce((last, s, i) => (s.progress > 0 ? i : last), 0);
  return {
    stages: out,
    progress,
    eta,
    current: working >= 0 ? working : reached,
    running: out.flatMap((s) => s.jobs).filter((j) => j.state === 'running'),
  };
}

/** `1:05`, `12:40`, `1:02:03`. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
