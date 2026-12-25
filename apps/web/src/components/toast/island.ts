import { useCallback, useEffect, useRef, type CSSProperties } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { useUiStore, type HomeMode } from '@/store/ui';
import { useNarrow } from '@/workspace/useMedia';
import {
  DEFAULT_SLOT,
  colOf,
  effectiveSlot,
  rowOf,
  type IslandCol,
  type IslandRow,
  type IslandSlot,
} from './islandSlots';

/**
 * The island is one surface shared by the meeting alert and (in the Island layout) the toasts. While a toast holds it,
 * the meeting alert steps aside, and both use the `relay-island` layout id, so the island morphs from one into the
 * other and back instead of two pills crossing.
 *
 * It can be dragged by its grip to one of six slots, remembered per browser and per layout mode (the 3D workspace and
 * the classic layout have different free space).
 */
export const ISLAND_LAYOUT_ID = 'relay-island';

interface IslandState {
  /** A meeting (or the lab's stand-in) is showing on the island. */
  meeting: boolean;
  /** A toast holds the island right now. */
  toast: boolean;
  /** Where the island sits, per layout mode. */
  slot: Record<HomeMode, IslandSlot>;
  /** The one-time "Drag to move" hint has been shown in this browser. */
  hintSeen: boolean;
  setMeeting: (on: boolean) => void;
  setToast: (on: boolean) => void;
  setSlot: (mode: HomeMode, slot: IslandSlot) => void;
  reset: (mode: HomeMode) => void;
  setHintSeen: () => void;
}

export const useIslandStore = create<IslandState>()(
  persist(
    (set) => ({
      meeting: false,
      toast: false,
      slot: { scene: DEFAULT_SLOT, classic: DEFAULT_SLOT },
      hintSeen: false,
      setMeeting: (meeting) => set({ meeting }),
      setToast: (toast) => set({ toast }),
      setSlot: (mode, slot) => set((s) => ({ slot: { ...s.slot, [mode]: slot } })),
      reset: (mode) => set((s) => ({ slot: { ...s.slot, [mode]: DEFAULT_SLOT } })),
      setHintSeen: () => set({ hintSeen: true }),
    }),
    {
      name: 'core-island',
      version: 1,
      partialize: (s) => ({ slot: s.slot, hintSeen: s.hintSeen }),
    },
  ),
);

/** Sends the island back to the top centre in the current layout mode (Settings, ⌘K, the grip's double-click). */
export function resetIslandPosition(): void {
  useIslandStore.getState().reset(useUiStore.getState().homeMode);
}

export interface IslandPlacement {
  mode: HomeMode;
  /** The stored slot (what the user picked). */
  slot: IslandSlot;
  /** What is drawn: on a phone only the row counts. */
  shown: IslandSlot;
  row: IslandRow;
  col: IslandCol;
  /** The fixed container's classes and inline offset. */
  className: string;
  style: CSSProperties;
  /** Cards open toward the centre of the screen. */
  origin: string;
}

const JUSTIFY: Record<IslandCol, string> = {
  left: 'justify-start',
  center: 'justify-center',
  right: 'justify-end',
};

/**
 * Bottom slots rise above what already lives at the bottom: the agent bubble and the Glass stack on the right, the
 * workspace dock, the Wake/Dream pill and the Minimal pill toasts in the centre. Each publishes its height as a CSS
 * variable.
 */
const BOTTOM_LIFT: Record<IslandCol, string> = {
  left: '0px',
  center: 'var(--scene-dock-h, 0px) + var(--theme-switch-h, 0px) + var(--toast-pill-h, 0px)',
  right: 'var(--agent-bubble-bottom, 0px) + var(--toast-stack-h, 0px)',
};

/** The fixed container for a slot: its classes and inline offset (bottom slots rise above what lives there). */
export function slotContainer(shown: IslandSlot): { className: string; style: CSSProperties } {
  const row = rowOf(shown);
  const col = colOf(shown);
  return {
    className: [
      'pointer-events-none fixed inset-x-0 z-[70] flex px-3',
      JUSTIFY[col],
      row === 'top'
        ? 'top-[max(4rem,env(safe-area-inset-top))] min-[1440px]:top-[max(0.75rem,env(safe-area-inset-top))]'
        : '',
    ].join(' '),
    style:
      row === 'bottom'
        ? {
            bottom: `calc(max(0.75rem, env(safe-area-inset-bottom)) + ${BOTTOM_LIFT[col]})`,
            transition: 'bottom 0.28s cubic-bezier(0.2, 0.8, 0.2, 1)',
          }
        : {},
  };
}

export function useIslandPlacement(): IslandPlacement {
  const mode = useUiStore((s) => s.homeMode);
  const slot = useIslandStore((s) => s.slot[mode]) ?? DEFAULT_SLOT;
  const narrow = useNarrow();
  const shown = effectiveSlot(slot, narrow);
  const row = rowOf(shown);
  const col = colOf(shown);
  return {
    mode,
    slot,
    shown,
    row,
    col,
    ...slotContainer(shown),
    origin: `${row === 'top' ? 'top' : 'bottom'} ${col === 'center' ? 'center' : col}`,
  };
}

/** A drag of the island in progress: what the drop targets draw, and where each slot's centre is on screen. */
interface IslandDragState {
  dragging: boolean;
  /** The island's size when the drag began, so the measured slot boxes match it. */
  size: { w: number; h: number; round: boolean };
  /** The slot a drop would land in now. */
  target: IslandSlot | null;
  /** Each slot's resting centre, measured from island-sized boxes in the slot containers. */
  centers: Partial<Record<IslandSlot, { x: number; y: number }>>;
  start: (size: IslandDragState['size'], target: IslandSlot) => void;
  setTarget: (target: IslandSlot) => void;
  setCenters: (centers: IslandDragState['centers']) => void;
  end: () => void;
}

export const useIslandDragStore = create<IslandDragState>((set) => ({
  dragging: false,
  size: { w: 200, h: 38, round: true },
  target: null,
  centers: {},
  start: (size, target) => set({ dragging: true, size, target }),
  setTarget: (target) => set((s) => (s.target === target ? s : { target })),
  setCenters: (centers) => set({ centers }),
  end: () => set({ dragging: false, target: null }),
}));

/**
 * Publishes an element's height (plus a gap) as a CSS variable on the root while it is mounted and has any, for the
 * island's lift. Returns a callback ref, so an element that mounts later is picked up too.
 */
export function usePublishHeight<T extends HTMLElement>(
  name: string,
  gap = 8,
): (el: T | null) => void {
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);
  return useCallback(
    (el: T | null) => {
      cleanup.current?.();
      cleanup.current = null;
      if (!el) return;
      const root = document.documentElement.style;
      const sync = () => {
        const h = el.offsetHeight;
        if (h > 0) root.setProperty(name, `${h + gap}px`);
        else root.removeProperty(name);
      };
      const ro = new ResizeObserver(sync);
      ro.observe(el);
      sync();
      cleanup.current = () => {
        ro.disconnect();
        root.removeProperty(name);
      };
    },
    [name, gap],
  );
}
