/** Yes / no in spoken Indonesian and English, for the confirm gate. Anything else is "neither". */
const YES = new Set([
  'yes',
  'yeah',
  'yep',
  'yup',
  'si',
  'ok',
  'okay',
  'sure',
  'confirm',
  'ya',
  'iya',
  'oke',
  'boleh',
  'lanjut',
  'lanjutkan',
  'sip',
  'siap',
  'betul',
  'benar',
  'gas',
]);
const NO = new Set([
  'no',
  'nope',
  'cancel',
  'stop',
  'abort',
  'tidak',
  'nggak',
  'gak',
  'enggak',
  'ga',
  'batal',
  'batalkan',
  'jangan',
  'tak',
]);

/** Words that name the action itself when it stops something ("yes, stop it"), not a no. */
const STOP_WORDS = new Set(['stop', 'hentikan', 'berhenti', 'stopkan']);

/** The longest reply that still counts as an answer (unless it is nothing but yes words). */
const MAX_ANSWER_WORDS = 4;

/** A reply this short that is neither yes nor no is a mumble or a mishearing, not a new request: ask once more. */
const MUMBLE_WORDS = 2;

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[a-z]+/g) ?? [];

/**
 * Yes, no or neither. A reply made only of yes words is a yes at any length ("si, si, si, si, si"). With `stops` (the
 * action stops something), "stop" next to a yes word repeats the action rather than refusing it.
 */
export function answerOf(text: string, opts: { stops?: boolean } = {}): 'yes' | 'no' | null {
  const words = wordsOf(text);
  if (words.length === 0) return null;
  if (words.every((w) => YES.has(w))) return 'yes';
  if (words.length > MAX_ANSWER_WORDS) return null;
  const yes = words.some((w) => YES.has(w));
  const no = words.some((w) => NO.has(w) && !(opts.stops && yes && STOP_WORDS.has(w)));
  if (no) return 'no';
  if (yes) return 'yes';
  return null;
}

/** "Jarvis, reset" / "mulai dari awal": start a fresh Jarvis chat (after a confirmation). */
export function isResetCommand(text: string): boolean {
  const t = text
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return /\b(reset|start over|start fresh|new chat|mulai dari awal|mulai ulang|mulai baru|chat baru|lupakan semuanya|forget everything)\b/.test(
    t,
  );
}

export interface PendingAction {
  /** Short, spoken: what is about to happen. */
  summary: string;
  /** Runs once the confirmation is complete. */
  run: () => Promise<string>;
  /** Always needs a second "yes", whatever the setting says (deleting, closing). */
  double?: boolean;
  /** Stops something: "yes, stop it" counts as a yes. */
  stops?: boolean;
}

export type GateReply =
  | { kind: 'idle' }
  | { kind: 'say'; text: string }
  | { kind: 'done'; text: string }
  /** The reply was neither yes nor no: the proposal is off, and the reply goes on to the model. */
  | { kind: 'dropped'; summary: string };

/**
 * The spoken confirm gate for anything that changes something. One "yes" runs it; with `double`, Jarvis says what will
 * happen and needs a second "yes". Only a clear yes counts, a "no" (or a new unrelated request) drops it, so a
 * mishearing cannot run it. A short reply that is neither gets the question once more. The action itself is a closure
 * the server holds: the model never gets to say "confirmed".
 */
export class ConfirmGate {
  private pending: { action: PendingAction; yes: number; unclear: number } | null = null;

  constructor(
    private readonly t: {
      double: () => boolean;
      /** Spoken lines (language chosen by the caller). */
      ask: (summary: string) => string;
      askAgain: (summary: string) => string;
      /** A short reply that was neither yes nor no: the question once more. */
      unclear: (summary: string) => string;
      cancelled: () => string;
    },
  ) {}

  get waiting(): boolean {
    return this.pending !== null;
  }

  /** Park an action and say what to confirm. */
  propose(action: PendingAction): string {
    this.pending = { action, yes: 0, unclear: 0 };
    return this.t.ask(action.summary);
  }

  async hear(text: string): Promise<GateReply> {
    const p = this.pending;
    if (!p) return { kind: 'idle' };
    const a = answerOf(text, p.action.stops ? { stops: true } : {});
    if (a === null) {
      // A short mumble ("hmm", a misheard word) gets the question once more; anything longer is a new request.
      const words = wordsOf(text).length;
      if (p.unclear === 0 && words > 0 && words <= MUMBLE_WORDS && !isResetCommand(text)) {
        p.unclear = 1;
        return { kind: 'say', text: this.t.unclear(p.action.summary) };
      }
      this.pending = null; // something else was said: the proposal is off
      return { kind: 'dropped', summary: p.action.summary };
    }
    if (a === 'no') {
      this.pending = null;
      return { kind: 'say', text: this.t.cancelled() };
    }
    p.yes += 1;
    if ((p.action.double || this.t.double()) && p.yes < 2)
      return { kind: 'say', text: this.t.askAgain(p.action.summary) };
    this.pending = null;
    return { kind: 'done', text: await p.action.run() };
  }

  clear(): void {
    this.pending = null;
  }
}
