import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** How Relay draws "still working": a baton handed along a line, a breathing orb, or ink lines being written. */
export type LoaderStyle = 'baton' | 'orb' | 'ink';

export const LOADER_STYLES: readonly LoaderStyle[] = ['baton', 'orb', 'ink'];

interface LoaderState {
  style: LoaderStyle;
  setStyle: (style: LoaderStyle) => void;
}

/** Browser-local, like the rest of Appearance. Its own key so it never touches the `core-ui` store's migrations. */
export const useLoaderStore = create<LoaderState>()(
  persist(
    (set) => ({
      style: 'baton',
      setStyle: (style) => set({ style }),
    }),
    {
      name: 'core-loader',
      version: 1,
      partialize: (s) => ({ style: s.style }),
    },
  ),
);
