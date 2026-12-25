import { create } from 'zustand';
import type { AppEvent } from '@relay/shared';

/**
 * Jarvis's background reports in this tab: the `jarvis.report` events the server sent, waiting until Jarvis is free
 * (no exchange, no follow-up window, no pause) and this tab is the one that speaks. Every open tab keeps the queue; only
 * the speaker tab takes from it, and it tells the others what it took so nothing is said twice.
 *
 * The speaker tab: the one that has focus, else the one used most recently (focus, a click, a key).
 */

export type Report = Extract<AppEvent, { type: 'jarvis.report' }>;

/** A report older than this when Jarvis is finally free is no news any more (a reconnect replays old ones too). */
export const REPORT_MAX_AGE_MS = 2 * 60_000;
/** Never more than this many waiting: the oldest go first. */
const MAX_WAITING = 20;

interface ReportQueue {
  items: Report[];
  push: (r: Report) => void;
  /** Everything still fresh, taken out of the queue. */
  take: (now?: number) => Report[];
  /** Another tab said these. */
  drop: (keys: readonly string[]) => void;
}

export const useReportQueue = create<ReportQueue>((set, get) => ({
  items: [],
  push: (r) =>
    set((s) =>
      s.items.some((x) => x.key === r.key) ? s : { items: [...s.items, r].slice(-MAX_WAITING) },
    ),
  take: (now = Date.now()) => {
    const fresh = get().items.filter((r) => now - r.at <= REPORT_MAX_AGE_MS);
    set({ items: [] });
    return fresh;
  },
  drop: (keys) => set((s) => ({ items: s.items.filter((r) => !keys.includes(r.key)) })),
}));

/* ───────────────────────── which tab speaks ───────────────────────── */

const CHANNEL = 'relay-jarvis';
type Msg =
  | { kind: 'active'; tab: string; at: number }
  | { kind: 'gone'; tab: string }
  | { kind: 'said'; tab: string; keys: string[] };

/** Pure: is `me` the tab that speaks? Focus wins; else the most recent use (ties: the smaller id, so only one does). */
export function isSpeakerTab(
  me: { tab: string; at: number; focused: boolean },
  others: ReadonlyMap<string, number>,
): boolean {
  if (me.focused) return true;
  for (const [tab, at] of others) {
    if (at > me.at || (at === me.at && tab < me.tab)) return false;
  }
  return true;
}

class TabElection {
  readonly tab = Math.random().toString(36).slice(2, 10);
  private lastActive = Date.now();
  private readonly others = new Map<string, number>();
  private channel: BroadcastChannel | null = null;
  private users = 0;

  private readonly onActive = () => {
    this.lastActive = Date.now();
    this.post({ kind: 'active', tab: this.tab, at: this.lastActive });
  };
  private readonly onGone = () => this.post({ kind: 'gone', tab: this.tab });

  /** Starts taking part; returns a stop function. Several callers share one channel. */
  join(): () => void {
    this.users += 1;
    if (this.users === 1) this.open();
    return () => {
      this.users -= 1;
      if (this.users === 0) this.close();
    };
  }

  isSpeaker(): boolean {
    return isSpeakerTab(
      { tab: this.tab, at: this.lastActive, focused: document.hasFocus() },
      this.others,
    );
  }

  /** Tell the other tabs these were said here. */
  said(keys: string[]): void {
    if (keys.length) this.post({ kind: 'said', tab: this.tab, keys });
  }

  private post(m: Msg): void {
    try {
      this.channel?.postMessage(m);
    } catch {
      /* a closed channel */
    }
  }

  private open(): void {
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(CHANNEL);
      this.channel.onmessage = (e: MessageEvent<Msg>) => {
        const m = e.data;
        if (!m || m.tab === this.tab) return;
        if (m.kind === 'active') this.others.set(m.tab, m.at);
        else if (m.kind === 'gone') this.others.delete(m.tab);
        else if (m.kind === 'said') useReportQueue.getState().drop(m.keys);
      };
    }
    window.addEventListener('focus', this.onActive);
    window.addEventListener('pointerdown', this.onActive, { passive: true });
    window.addEventListener('keydown', this.onActive);
    window.addEventListener('pagehide', this.onGone);
    this.onActive();
  }

  private close(): void {
    this.onGone();
    window.removeEventListener('focus', this.onActive);
    window.removeEventListener('pointerdown', this.onActive);
    window.removeEventListener('keydown', this.onActive);
    window.removeEventListener('pagehide', this.onGone);
    this.channel?.close();
    this.channel = null;
    this.others.clear();
  }
}

export const tabElection = new TabElection();

/* ───────────────────────── said exactly once ───────────────────────── */

const SAID_KEY = 'relay-jarvis-said';
/** How long a said report is remembered across tabs (longer than any report stays fresh). */
const SAID_TTL_MS = 10 * 60_000;

type SaidStore = Pick<Storage, 'getItem' | 'setItem'>;

/** Pure: which of `keys` are not said yet, and the record with them marked said at `now`. */
export function claimFrom(
  record: Record<string, number>,
  keys: readonly string[],
  now: number,
): { mine: string[]; record: Record<string, number> } {
  const next: Record<string, number> = {};
  for (const [k, at] of Object.entries(record)) if (now - at < SAID_TTL_MS) next[k] = at;
  const mine = keys.filter((k) => next[k] === undefined);
  for (const k of mine) next[k] = now;
  return { mine, record: next };
}

function readSaid(store: SaidStore): Record<string, number> {
  try {
    const v: unknown = JSON.parse(store.getItem(SAID_KEY) ?? '{}');
    return v && typeof v === 'object' ? (v as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/**
 * Claims reports for this tab, exactly once across every open tab: a browser lock lets one tab at a time read and
 * mark the shared record (localStorage), so two tabs that both think they speak never say the same report.
 * Returns the keys this tab may say.
 */
export async function claimReports(
  keys: readonly string[],
  store: SaidStore = localStorage,
): Promise<string[]> {
  const claim = () => {
    const { mine, record } = claimFrom(readSaid(store), keys, Date.now());
    try {
      store.setItem(SAID_KEY, JSON.stringify(record));
    } catch {
      /* storage full or blocked: say them here anyway */
    }
    return mine;
  };
  if (typeof navigator !== 'undefined' && navigator.locks?.request)
    return navigator.locks.request('relay-jarvis-said', claim);
  return claim();
}
