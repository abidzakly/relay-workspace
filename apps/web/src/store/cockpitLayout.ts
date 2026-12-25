import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * How the Cockpit is laid out: `focus` fills the window with a session rail beside the chat, `classic` is the focus
 * sheet with the helper dock under it.
 */
export type CockpitLayout = 'focus' | 'classic';

export const COCKPIT_LAYOUTS: readonly CockpitLayout[] = ['focus', 'classic'];

interface CockpitLayoutState {
  layout: CockpitLayout;
  /** Focus on a desk: the session rail shows names, or folds to its figures. */
  railOpen: boolean;
  setLayout: (layout: CockpitLayout) => void;
  setRailOpen: (open: boolean) => void;
}

/** Browser-local, like the rest of Appearance. Its own key so it never touches the `core-ui` store's migrations. */
export const useCockpitLayout = create<CockpitLayoutState>()(
  persist(
    (set) => ({
      layout: 'focus',
      railOpen: true,
      setLayout: (layout) => set({ layout }),
      setRailOpen: (railOpen) => set({ railOpen }),
    }),
    {
      name: 'core-cockpit-layout',
      version: 1,
      partialize: (s) => ({ layout: s.layout, railOpen: s.railOpen }),
    },
  ),
);
