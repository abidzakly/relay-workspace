import { create } from 'zustand';

/** A suggested reply Shift-clicked to edit first: it goes into that session's reply box. */
export const useActionDraft = create<{
  pending: { sessionId: string; text: string } | null;
  push: (sessionId: string, text: string) => void;
  take: (sessionId: string) => string | null;
}>((set, get) => ({
  pending: null,
  push: (sessionId, text) => set({ pending: { sessionId, text } }),
  take: (sessionId) => {
    const p = get().pending;
    if (!p || p.sessionId !== sessionId) return null;
    set({ pending: null });
    return p.text;
  },
}));
