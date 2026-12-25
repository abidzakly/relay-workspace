import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * How toasts look: a glass deck in the corner, the Dynamic Island at the top (shared with the meeting alert), or a
 * quiet pill at the bottom. `expressive` adds sound, haptics and a small burst on success, on top of any layout.
 */
export type ToastLayout = 'stack' | 'island' | 'pill';

export const TOAST_LAYOUTS: readonly ToastLayout[] = ['stack', 'island', 'pill'];

interface ToastPrefs {
  layout: ToastLayout;
  expressive: boolean;
  setLayout: (layout: ToastLayout) => void;
  setExpressive: (on: boolean) => void;
}

/**
 * v2 added a glass material and a drop indicator choice; both were retired (the glass is the same everywhere, the
 * drop indicator is always the lit zones), so they are dropped. The layout and Expressive are kept.
 */
export function migrateToastPrefs(persisted: unknown, _version: number): ToastPrefs {
  const {
    glass: _glass,
    dropIndicator: _drop,
    ...s
  } = (persisted ?? {}) as Partial<ToastPrefs> & { glass?: unknown; dropIndicator?: unknown };
  return s as ToastPrefs;
}

/** Browser-local, like the rest of Appearance. Its own key so it never touches the `core-ui` store's migrations. */
export const useToastPrefs = create<ToastPrefs>()(
  persist(
    (set) => ({
      layout: 'stack',
      expressive: false,
      setLayout: (layout) => set({ layout }),
      setExpressive: (expressive) => set({ expressive }),
    }),
    {
      name: 'core-toast',
      version: 4,
      migrate: migrateToastPrefs,
      partialize: (s) => ({
        layout: s.layout,
        expressive: s.expressive,
      }),
    },
  ),
);
