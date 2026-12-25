import { createContext, useContext, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';

/**
 * "Mark again" in an AI chat (Ask AI, Code Review Explain, Create MR chat): a sent image goes back into the box of the
 * same chat. Each chat has its own scope, so with several Ask AI panels open the copy lands in the right one. The
 * cockpit has its own global `useMarkAgain`.
 */
interface MarkAgainState {
  pending: File | null;
  push: (file: File) => void;
  take: () => File | null;
}

type MarkAgainStore = StoreApi<MarkAgainState>;

const createMarkAgain = (): MarkAgainStore =>
  createStore<MarkAgainState>((set, get) => ({
    pending: null,
    push: (file) => set({ pending: file }),
    take: () => {
      const f = get().pending;
      set({ pending: null });
      return f;
    },
  }));

const MarkAgainContext = createContext<MarkAgainStore | null>(null);
/** Outside any scope: nothing is ever pushed, so the box never receives a copy. */
const NONE = createMarkAgain();

/** Wraps one chat: its history (where "Mark again" is) and its box (which takes the copy). */
export function MarkAgainScope({ children }: { children: ReactNode }) {
  const [store] = useState(createMarkAgain);
  return <MarkAgainContext.Provider value={store}>{children}</MarkAgainContext.Provider>;
}

/** The chat's scope; null outside one (then "Mark again" is not offered). */
export const useMarkAgainStore = (): MarkAgainStore | null => useContext(MarkAgainContext);

/** The image waiting to go back into this chat's box. */
export function useMarkAgainPending(): { pending: File | null; take: () => File | null } {
  const store = useMarkAgainStore() ?? NONE;
  const pending = useStore(store, (s) => s.pending);
  return { pending, take: store.getState().take };
}
