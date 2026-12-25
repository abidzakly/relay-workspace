import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * Which chat projects (folders) are folded in this browser (`relay-chat-folds`). One state for every chat list: the
 * Cockpit sidebar, the focus rail and the bubble's Chats tab. It survives leaving the page and reloads.
 */
interface ChatFoldState {
  closedProjects: Record<string, true>;
  toggleProject: (id: string) => void;
  openProject: (id: string) => void;
}

const without = (m: Record<string, true>, id: string): Record<string, true> => {
  const { [id]: _drop, ...rest } = m;
  return rest;
};

/** The folded projects in saved data: only ids set to `true` count; anything else reads as none. */
export function readFolds(raw: unknown): Record<string, true> {
  const out: Record<string, true> = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw)) if (v === true) out[k] = true;
  }
  return out;
}

export const useChatFolds = create<ChatFoldState>()(
  persist(
    (set) => ({
      closedProjects: {},
      toggleProject: (id) =>
        set((s) => ({
          closedProjects: s.closedProjects[id]
            ? without(s.closedProjects, id)
            : { ...s.closedProjects, [id]: true },
        })),
      openProject: (id) =>
        set((s) => (s.closedProjects[id] ? { closedProjects: without(s.closedProjects, id) } : s)),
    }),
    {
      name: 'relay-chat-folds',
      version: 1,
      partialize: (s) => ({ closedProjects: s.closedProjects }),
      // Saved data that is not a map of ids starts over unfolded.
      merge: (saved, cur) => ({
        ...cur,
        closedProjects: readFolds(
          (saved as { closedProjects?: unknown } | undefined)?.closedProjects,
        ),
      }),
    },
  ),
);
