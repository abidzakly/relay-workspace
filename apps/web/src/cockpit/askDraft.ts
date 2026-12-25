/**
 * A question card's half-filled answer, kept in this browser's localStorage so it survives switching chats and
 * reloading: the picked options, each "Other" text, and the "Chat about this" text when that step is open. Images
 * attached to an answer are not kept (files). The draft is removed once the card is answered or closed.
 *
 * Keyed by session and ask: Cursor and Codex number their asks per session (`cursor-plan-1`), so an ask id alone is
 * not unique.
 */
export interface AskDraft {
  picked: Record<string, string[]>;
  other: Record<string, string>;
  /** The "Chat about this" text; null when that step is not open. */
  discuss: string | null;
}

const keyOf = (sessionId: string, askId: string) => `cockpit-ask-draft:${sessionId}:${askId}`;

const strings = (v: unknown): Record<string, string> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
    ? Object.fromEntries(
        Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string'),
      )
    : {};

const lists = (v: unknown): Record<string, string[]> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
    ? Object.fromEntries(
        Object.entries(v)
          .filter((e): e is [string, unknown[]] => Array.isArray(e[1]))
          .map(([k, l]) => [k, l.filter((x): x is string => typeof x === 'string')]),
      )
    : {};

/** The saved draft, or null when there is none (or it can't be read). */
export function readAskDraft(sessionId: string, askId: string): AskDraft | null {
  try {
    const raw = localStorage.getItem(keyOf(sessionId, askId));
    if (!raw) return null;
    const d = JSON.parse(raw) as Record<string, unknown>;
    return {
      picked: lists(d.picked),
      other: strings(d.other),
      discuss: typeof d.discuss === 'string' ? d.discuss : null,
    };
  } catch {
    return null;
  }
}

const isEmpty = (d: AskDraft) =>
  d.discuss === null &&
  Object.values(d.picked).every((l) => l.length === 0) &&
  Object.values(d.other).every((s) => !s);

export function writeAskDraft(sessionId: string, askId: string, d: AskDraft): void {
  try {
    if (isEmpty(d)) localStorage.removeItem(keyOf(sessionId, askId));
    else localStorage.setItem(keyOf(sessionId, askId), JSON.stringify(d));
  } catch {
    /* the draft only lives on screen */
  }
}

export function clearAskDraft(sessionId: string, askId: string): void {
  try {
    localStorage.removeItem(keyOf(sessionId, askId));
  } catch {
    /* nothing to clear */
  }
}
