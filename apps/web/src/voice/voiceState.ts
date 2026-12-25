import { create } from 'zustand';

/** `paused`: "stop" paused the reply; "lanjut" resumes it until `pausedUntil`. */
export type IslandPhase =
  'idle' | 'listening' | 'thinking' | 'speaking' | 'paused' | 'muted' | 'error';

/** `pill`: collapsed. `peek`: only the latest exchange (opens by itself). `full`: every line (only on a tap). */
export type IslandView = 'pill' | 'peek' | 'full';

/** The latest exchange: the last thing you said and everything after it. */
export function latestExchange(turns: Turn[]): Turn[] {
  const i = turns.map((t) => t.who).lastIndexOf('you');
  return i < 0 ? turns.slice(-1) : turns.slice(i);
}

/** One line of the conversation card: what you said (as heard), or what Jarvis answered (and why it was silent). */
export interface Turn {
  who: 'you' | 'jarvis';
  text: string;
  /** Jarvis could not say it out loud: the reason. */
  error?: string;
}

interface VoiceState {
  phase: IslandPhase;
  /** A short line the island shows under the phase (what was heard, why it did not wake). */
  note: string | null;
  /** Why the last candidate did not wake Jarvis (shown for a few seconds). */
  hint: WakeHint | null;
  setHint: (hint: WakeHint | null) => void;
  muted: boolean;
  setPhase: (phase: IslandPhase, note?: string | null) => void;
  /** While paused: when the paused reply is dropped (ms since epoch). */
  pausedUntil: number | null;
  setPausedUntil: (at: number | null) => void;
  /** While paused: what the island's two buttons do ("Lanjutkan" hears the rest, "Giliran saya" opens the mic). */
  pauseControls: { resume: () => void; skip: () => void } | null;
  setPauseControls: (c: { resume: () => void; skip: () => void } | null) => void;
  setMuted: (muted: boolean) => void;
  /** The conversation since the last wake word; the island opens into it. */
  turns: Turn[];
  /** How far the island is open: a pill, the latest exchange only, or the whole conversation. */
  view: IslandView;
  setView: (view: IslandView) => void;
  /** A new wake word: a fresh conversation, island collapsed. */
  startConversation: () => void;
  /** A new line: the island peeks at the latest exchange (unless the whole conversation is already open). */
  addTurn: (turn: Turn) => void;
  /** Jarvis's last answer could not be heard: say why under it. */
  failLastReply: (error: string) => void;
  /** The setup wizard; opened by the first-launch card and by the download pill. */
  wizardOpen: boolean;
  setWizardOpen: (open: boolean) => void;
}

export const useVoiceState = create<VoiceState>((set) => ({
  phase: 'idle',
  note: null,
  hint: null,
  setHint: (hint) => set({ hint }),
  muted: false,
  setPhase: (phase, note = null) => set({ phase, note }),
  pausedUntil: null,
  setPausedUntil: (pausedUntil) => set({ pausedUntil }),
  pauseControls: null,
  setPauseControls: (pauseControls) => set({ pauseControls }),
  turns: [],
  view: 'pill',
  setView: (view) => set({ view }),
  startConversation: () => set({ turns: [], view: 'pill' }),
  addTurn: (turn) =>
    set((s) => ({ turns: [...s.turns, turn], view: s.view === 'full' ? 'full' : 'peek' })),
  failLastReply: (error) =>
    set((s) => {
      const i = s.turns.map((t) => t.who).lastIndexOf('jarvis');
      if (i < 0) return {};
      const turns = s.turns.slice();
      turns[i] = { ...turns[i]!, error };
      return { turns };
    }),
  wizardOpen: false,
  setWizardOpen: (wizardOpen) => set({ wizardOpen }),
  setMuted: (muted) => set({ muted, phase: muted ? 'muted' : 'idle', note: null }),
}));

/** The island's hint after a candidate that did not wake Jarvis. */
export type WakeHint =
  | { kind: 'notName'; heard: string }
  | { kind: 'notYou' }
  | { kind: 'problem'; message: string }
  /** The browser would not play Jarvis's reply until the page is clicked. */
  | { kind: 'playBlocked' };

export const formatBytes = (n: number): string =>
  n >= 1e9
    ? `${(n / 1e9).toFixed(1)} GB`
    : n >= 1e6
      ? `${Math.round(n / 1e6)} MB`
      : `${Math.max(1, Math.round(n / 1e3))} KB`;
