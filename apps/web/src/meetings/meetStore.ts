import type { AiGeneratedBy, LocalRepeat, MeetingQuickGuess } from '@relay/shared';
import { create } from 'zustand';

/**
 * The "New" actions, asked from anywhere (the Meetings page, the command palette) and carried out by `MeetLinkHost`
 * in the layout. Starting an instant meeting opens a blank tab right away, inside the click, so a pop-up blocker lets
 * it through; the call's link goes into it once it is made.
 */

export type MeetAsk = 'later' | 'instant';

/** "Generate" in the Add meeting dialog: the link goes into its Call link field instead of a result dialog. */
export interface MeetAskOptions {
  name?: string | null;
  fill?: (uri: string) => void;
}

export interface SchedulePrefill {
  joinUrl?: string;
  title?: string;
  /** From "Describe it": what the sentence said, the rest keeps the form's defaults. */
  start?: number | null;
  minutes?: number | null;
  repeat?: LocalRepeat | null;
  guests?: string[];
  /** Names that matched no one or several people: the form asks which. */
  unsure?: MeetingQuickGuess[];
  conference?: 'none' | 'meet' | 'teams';
  place?: string | null;
  notes?: string | null;
  /** What the AI found unclear. */
  note?: string | null;
  /** The agent and model that filled the form in from the sentence. */
  generatedBy?: AiGeneratedBy | null;
}

interface MeetState {
  ask: ({ kind: MeetAsk; seq: number } & MeetAskOptions) | null;
  /** A link for a form's field is being made (the field's button shows it). */
  filling: boolean;
  /** Open the Schedule dialog on the Meetings page, optionally filled in. */
  schedule: (SchedulePrefill & { seq: number }) | null;
  start: (kind: MeetAsk, opts?: MeetAskOptions) => void;
  setFilling: (v: boolean) => void;
  done: () => void;
  openSchedule: (p?: SchedulePrefill) => void;
  scheduleOpened: () => void;
}

let tab: Window | null = null;

function reserveTab(): void {
  try {
    tab = window.open('about:blank', '_blank');
  } catch {
    tab = null;
  }
}

/** Points the tab opened on click at `url`. False when there is none (blocked, or closed meanwhile). */
export function sendTab(url: string): boolean {
  const w = tab;
  tab = null;
  if (!w || w.closed) return false;
  try {
    w.opener = null;
    w.location.href = url;
    return true;
  } catch {
    return false;
  }
}

/** Closes the tab opened on click (the link could not be made). */
export function dropTab(): void {
  if (tab && !tab.closed) tab.close();
  tab = null;
}

let seq = 0;

export const useMeetStore = create<MeetState>((set) => ({
  ask: null,
  schedule: null,
  filling: false,
  start: (kind, opts = {}) => {
    if (kind === 'instant') reserveTab();
    set({ ask: { kind, seq: ++seq, ...opts } });
  },
  setFilling: (filling) => set({ filling }),
  done: () => set({ ask: null }),
  openSchedule: (p = {}) => set({ schedule: { ...p, seq: ++seq } }),
  scheduleOpened: () => set({ schedule: null }),
}));

const MAKER_KEY = 'relay.meetings.linkMaker';

/** The account picked last time to make links. */
export function pickedMaker(): string | null {
  try {
    return localStorage.getItem(MAKER_KEY);
  } catch {
    return null;
  }
}

export function pickMaker(id: string): void {
  try {
    localStorage.setItem(MAKER_KEY, id);
  } catch {
    /* private mode: the first ready account is used */
  }
}

/** Where a browser can make a room without Relay: Google's and Microsoft's own "new meeting" pages. */
export const FALLBACK_URL = {
  meet: 'https://meet.google.com/new',
  teams: 'https://teams.microsoft.com/l/meeting/new',
} as const;

export function copyText(text: string): Promise<void> {
  return navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('no clipboard'));
}
