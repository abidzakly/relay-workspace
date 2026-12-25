/**
 * Where the island may sit: one of six slots, top or bottom × left, centre or right. Pure helpers, so the snapping
 * and the keyboard moves are testable without a browser.
 */
export type IslandRow = 'top' | 'bottom';
export type IslandCol = 'left' | 'center' | 'right';
export type IslandSlot = `${IslandRow}-${IslandCol}`;

export const ISLAND_SLOTS: readonly IslandSlot[] = [
  'top-left',
  'top-center',
  'top-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
];

export const DEFAULT_SLOT: IslandSlot = 'top-center';

export const rowOf = (s: IslandSlot) => s.split('-')[0] as IslandRow;
export const colOf = (s: IslandSlot) => s.split('-')[1] as IslandCol;
const slot = (r: IslandRow, c: IslandCol): IslandSlot => `${r}-${c}`;

/** The slot whose region holds this point: thirds across, halves down. */
export function nearestSlot(x: number, y: number, vw: number, vh: number): IslandSlot {
  const col: IslandCol = x < vw / 3 ? 'left' : x > (vw * 2) / 3 ? 'right' : 'center';
  return slot(y > vh / 2 ? 'bottom' : 'top', col);
}

const COLS: readonly IslandCol[] = ['left', 'center', 'right'];

/** Arrow keys step between slots (clamped at the edges); Home goes back to the default. Null = not a move key. */
export function moveSlot(s: IslandSlot, key: string): IslandSlot | null {
  const r = rowOf(s);
  const c = COLS.indexOf(colOf(s));
  switch (key) {
    case 'ArrowUp':
      return slot('top', colOf(s));
    case 'ArrowDown':
      return slot('bottom', colOf(s));
    case 'ArrowLeft':
      return slot(r, COLS[Math.max(0, c - 1)]!);
    case 'ArrowRight':
      return slot(r, COLS[Math.min(2, c + 1)]!);
    case 'Home':
      return DEFAULT_SLOT;
    default:
      return null;
  }
}

/** On a phone only the row counts: the island is nearly full width, so it is always centred. */
export const effectiveSlot = (s: IslandSlot, narrow: boolean): IslandSlot =>
  narrow ? slot(rowOf(s), 'center') : s;

/** The slot whose resting centre is closest to this point (the island's centre while it is dragged). */
export function nearestSlotTo(
  point: { x: number; y: number },
  centers: Partial<Record<IslandSlot, { x: number; y: number }>>,
): IslandSlot | null {
  let best: IslandSlot | null = null;
  let bestD = Infinity;
  for (const s of ISLAND_SLOTS) {
    const c = centers[s];
    if (!c) continue;
    const d = (c.x - point.x) ** 2 + (c.y - point.y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}
