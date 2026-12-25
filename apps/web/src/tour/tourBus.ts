import { create } from 'zustand';

/**
 * The tour's event bus. Components call `emitTour('palette.open')` when the user really does something; the engine
 * reads `seen` to tell whether a mission is done. Emitting with no tour running is free: the set is tiny and is
 * cleared whenever a chapter starts.
 */
interface TourBus {
  seen: ReadonlySet<string>;
  emit: (name: string) => void;
  reset: () => void;
}

export const useTourBus = create<TourBus>((set, get) => ({
  seen: new Set(),
  emit: (name) => {
    if (get().seen.has(name)) return;
    set({ seen: new Set(get().seen).add(name) });
  },
  reset: () => set({ seen: new Set() }),
}));

/** For components outside React render: `emitTour('composer.longTask')`. */
export const emitTour = (name: string): void => useTourBus.getState().emit(name);
