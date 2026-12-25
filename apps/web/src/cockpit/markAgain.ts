import { create } from 'zustand';

/**
 * "Mark again" on an image already sent: the chat's composer takes the copy (and opens it to mark). One at a time; the
 * composer takes it as soon as it sees it.
 */
export const useMarkAgain = create<{
  pending: File | null;
  push: (file: File) => void;
  take: () => File | null;
}>((set, get) => ({
  pending: null,
  push: (file) => set({ pending: file }),
  take: () => {
    const f = get().pending;
    set({ pending: null });
    return f;
  },
}));
