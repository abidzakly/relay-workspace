import { create } from 'zustand';
import type { Mark } from './marks';

/**
 * A new chat whose first message could not be sent: the chat exists, so it opens with what was in the composer (its
 * files and their marks; the text goes through `keepDraft`) and the reason. Kept in memory per session until that
 * chat's composer and page take it.
 */
export interface DraftHandoff {
  files: { file: File; marks?: Mark[] | undefined }[];
  error: string | null;
}

export const useDraftHandoff = create<{
  bySession: Readonly<Record<string, DraftHandoff>>;
  push: (sessionId: string, h: DraftHandoff) => void;
  /** The files, once: the composer takes them on mount. */
  takeFiles: (sessionId: string) => DraftHandoff['files'];
  /** The reason, once: the chat page shows it. */
  takeError: (sessionId: string) => string | null;
}>((set, get) => ({
  bySession: {},
  push: (sessionId, h) => set((s) => ({ bySession: { ...s.bySession, [sessionId]: h } })),
  takeFiles: (sessionId) => {
    const h = get().bySession[sessionId];
    if (!h || h.files.length === 0) return [];
    set((s) => ({ bySession: { ...s.bySession, [sessionId]: { ...h, files: [] } } }));
    return h.files;
  },
  takeError: (sessionId) => {
    const h = get().bySession[sessionId];
    if (!h?.error) return null;
    set((s) => ({ bySession: { ...s.bySession, [sessionId]: { ...h, error: null } } }));
    return h.error;
  },
}));
