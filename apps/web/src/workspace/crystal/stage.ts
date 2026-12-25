import { create } from 'zustand';
import { OBJECTS, type PickId } from '../registry';

/**
 * The revolving stage: every page is a crystal on one orbit, but only three are on stage at a time: the one in the
 * centre (big, the one Enter or a click opens) and its two neighbours, left and right. The rest wait small at the
 * back, in the fog. Turning the stage brings another crystal to the centre; nothing opens until the centre is
 * clicked or Enter is pressed.
 */
export const STAGE: readonly PickId[] = [...OBJECTS.map((o) => o.id), 'bench'];
const N = STAGE.length;

const SESSION_KEY = 'relay.stage.centre';

function initialCentre(): number {
  try {
    const saved = sessionStorage.getItem(SESSION_KEY) as PickId | null;
    const i = saved ? STAGE.indexOf(saved) : -1;
    if (i >= 0) return i;
  } catch {
    /* private mode */
  }
  return 0;
}

interface StageState {
  /** Index into `STAGE` of the crystal in the centre. Unbounded: the stage turns the short way via `wrap`. */
  turn: number;
  /** A live drag, in items: the stage follows the finger, then snaps. */
  drag: number;
  /** True once a deliberate choice was made this session, so the suggested next job no longer steals the centre. */
  chosen: boolean;
  centre: () => PickId;
  setCentre: (id: PickId, opts?: { chosen?: boolean }) => void;
  step: (by: number) => void;
  setDrag: (items: number) => void;
  /** Ends a drag: snaps to the nearest crystal. */
  release: () => void;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;
/** Wraps an offset in items to the short way round: [-N/2, N/2). */
export const wrap = (d: number) => mod(d + N / 2, N) - N / 2;

export const useStageStore = create<StageState>((set, get) => {
  const remember = (turn: number) => {
    try {
      sessionStorage.setItem(SESSION_KEY, STAGE[mod(turn, N)]!);
    } catch {
      /* private mode */
    }
  };
  return {
    turn: initialCentre(),
    drag: 0,
    chosen: false,
    centre: () => STAGE[mod(Math.round(get().turn), N)]!,
    setCentre: (id, opts) => {
      const i = STAGE.indexOf(id);
      if (i < 0) return;
      const { turn } = get();
      // The short way round from where the stage stands now.
      const next = turn + wrap(i - mod(turn, N));
      if (next === turn && !opts?.chosen) return;
      remember(next);
      set({ turn: next, chosen: get().chosen || !!opts?.chosen });
    },
    step: (by) => {
      const next = Math.round(get().turn) + by;
      remember(next);
      set({ turn: next, chosen: true });
    },
    setDrag: (items) => set({ drag: items }),
    release: () => {
      const { turn, drag } = get();
      const next = Math.round(turn + drag);
      remember(next);
      set({ turn: next, drag: 0, chosen: get().chosen || next !== turn });
    },
  };
});

/* ───────── where an item stands, from its offset to the centre ───────── */

/** Angle round the stage by offset: the neighbours stand well out to the sides, the rest crowd towards the back. */
function angleOf(d: number): number {
  const a = Math.abs(d);
  const deg =
    a <= 1 ? a * 52 : a <= 2 ? 52 + (a - 1) * 28 : 80 + ((a - 2) / Math.max(1, N / 2 - 2)) * 100;
  return (Math.sign(d) * Math.min(180, deg) * Math.PI) / 180;
}

/** Size by offset: the hero, the two on stage, the rest waiting. */
function scaleOf(d: number): number {
  const a = Math.abs(d);
  if (a <= 1) return 2.4 + (1.1 - 2.4) * smooth(a);
  if (a <= 2) return 1.1 + (0.55 - 1.1) * smooth(a - 1);
  return 0.55;
}
const smooth = (t: number) => t * t * (3 - 2 * t);

export const STAGE_RX = 6.2;
export const STAGE_RZ = 4.2;
/** The centre slot: where the hero stands, and where the camera flies in to open a page. Its crystal's base. */
export const CENTRE_SLOT: readonly [number, number, number] = [0, -0.6, 0];
/** How high the hero's centre is above its base (`HERO_SCALE` × `CRYSTAL_CENTRE` in `layout.ts`). */
export const HERO_CENTRE = 1.44;

export interface Placement {
  pos: [number, number, number];
  scale: number;
  /** 0 … 1: 1 on stage, fading for the ones waiting at the back. */
  presence: number;
}

/**
 * Where the crystal `d` items from the centre stands (d continuous, already wrapped). `aspect` (width / height) pulls
 * the two at the sides in on narrower windows, so they stay in view.
 */
export function placeOf(d: number, aspect = 16 / 9): Placement {
  const rx = STAGE_RX * Math.min(1, Math.max(0.6, aspect / 1.6));
  const th = angleOf(d);
  const a = Math.abs(d);
  const s = scaleOf(d);
  return {
    pos: [
      Math.sin(th) * rx,
      CENTRE_SLOT[1] + Math.min(1, a / 2) * 1.1 + (1 - Math.cos(th)) * 0.35,
      CENTRE_SLOT[2] + (Math.cos(th) - 1) * STAGE_RZ,
    ],
    scale: s,
    presence: a < 1.5 ? 1 : Math.max(0, 1 - (a - 1.5) * 0.9),
  };
}
