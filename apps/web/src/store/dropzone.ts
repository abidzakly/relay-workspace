import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** How an upload area looks while files are dragged over it: a frosted glass veil, or a pad the files land on. */
export type DropStyle = 'veil' | 'pad';

export const DROP_STYLES: readonly DropStyle[] = ['veil', 'pad'];

interface DropState {
  style: DropStyle;
  setStyle: (style: DropStyle) => void;
}

/** Browser-local, like the rest of Appearance. Its own key so it never touches the `core-ui` store's migrations. */
export const useDropStore = create<DropState>()(
  persist(
    (set) => ({
      style: 'veil',
      setStyle: (style) => set({ style }),
    }),
    {
      name: 'core-dropzone',
      version: 1,
      partialize: (s) => ({ style: s.style }),
    },
  ),
);
