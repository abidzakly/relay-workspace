import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { RunGroup } from './runItems';

/** What the bubble's panel shows: the list, one agent's chat, or one failed build's diagnosis chat. */
export type BubbleView =
  { type: 'list' } | { type: 'session'; id: string } | { type: 'build'; jobId: string };

/** The list's two tabs: what runs now, and every chat with the stopped agents. */
export type BubbleTab = 'running' | 'chats';

interface BubbleState {
  /** Settings → This browser: the bubble shows on every page but the Cockpit. */
  enabled: boolean;
  open: boolean;
  view: BubbleView;
  tab: BubbleTab;
  /** Groups folded in the list. */
  folded: RunGroup[];
  /** Rows picked for Stop / Force stop, by item key. Not kept across reloads. */
  picked: string[];
  setEnabled: (v: boolean) => void;
  setOpen: (v: boolean) => void;
  toggle: () => void;
  show: (view: BubbleView) => void;
  setTab: (tab: BubbleTab) => void;
  toggleFold: (g: RunGroup) => void;
  togglePick: (key: string) => void;
  setPicked: (keys: string[]) => void;
}

/** The agent bubble's state in this browser (`relay-agent-bubble` in localStorage). */
export const useBubbleStore = create<BubbleState>()(
  persist(
    (set) => ({
      enabled: true,
      open: false,
      view: { type: 'list' },
      tab: 'running',
      folded: [],
      picked: [],
      setEnabled: (enabled) => set(enabled ? { enabled } : { enabled, open: false }),
      setOpen: (open) => set({ open }),
      toggle: () => set((s) => ({ open: !s.open })),
      show: (view) => set({ view, open: true, picked: [] }),
      setTab: (tab) => set({ tab, picked: [] }),
      toggleFold: (g) =>
        set((s) => ({
          folded: s.folded.includes(g) ? s.folded.filter((x) => x !== g) : [...s.folded, g],
        })),
      togglePick: (key) =>
        set((s) => ({
          picked: s.picked.includes(key) ? s.picked.filter((k) => k !== key) : [...s.picked, key],
        })),
      setPicked: (picked) => set({ picked }),
    }),
    {
      name: 'relay-agent-bubble',
      version: 2,
      partialize: (s) => ({
        enabled: s.enabled,
        open: s.open,
        view: s.view,
        tab: s.tab,
        folded: s.folded,
      }),
      // v1 had no tabs: it opens on Running, as before.
      migrate: (saved) => ({ tab: 'running', ...(saved as object) }) as BubbleState,
    },
  ),
);
