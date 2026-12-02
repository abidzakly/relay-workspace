import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const AI_TIER_LAYOUTS = ['cards', 'matrix', 'tabs'] as const;
export type AiTierLayout = (typeof AI_TIER_LAYOUTS)[number];

interface AiTierViewState {
  layout: AiTierLayout;
  /** The "Suggested for Heavy" note was hidden. */
  suggestHidden: boolean;
  setLayout: (layout: AiTierLayout) => void;
  hideSuggest: () => void;
}

/** How Settings > AI engines shows the feature tiers. Browser-local, under `relay-ai-tier-view`; never holds data. */
export const useAiTierView = create<AiTierViewState>()(
  persist(
    (set) => ({
      layout: 'cards',
      suggestHidden: false,
      setLayout: (layout) => set({ layout }),
      hideSuggest: () => set({ suggestHidden: true }),
    }),
    { name: 'relay-ai-tier-view', version: 1 },
  ),
);
