import { type CockpitSession, grillOf, isConversationKind } from '@relay/shared';

/**
 * Which sessions get a name from their first message: chats, and agent sessions not started from a card (a card's
 * session reads as its card). Not once named, by AI or by hand; a `draft` name is still waiting for AI.
 */
export function wantsName(
  s: Pick<CockpitSession, 'kind' | 'cardId' | 'chat' | 'titleSource'>,
): boolean {
  if (s.chat) return !s.chat.titleSource || s.chat.titleSource === 'draft';
  return isConversationKind(s.kind) && !s.cardId && (!s.titleSource || s.titleSource === 'draft');
}

/** A session whose name is still a `draft`: the start of its first message, shown while AI names it. */
export function isDraftName(s: Pick<CockpitSession, 'chat' | 'titleSource'>): boolean {
  return (s.chat ? s.chat.titleSource : s.titleSource) === 'draft';
}

const PLACEHOLDER_WORDS = 6;
const PLACEHOLDER_CHARS = 48;

/**
 * A name from the start of a message, shown at once while AI names the session (and kept when AI cannot): its first
 * few words, cut on a word, with markdown marks, links and extra spaces taken out.
 */
export function placeholderTitle(text: string): string {
  const plain = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[`*#>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = plain.split(' ').filter(Boolean);
  let out = '';
  for (const w of words.slice(0, PLACEHOLDER_WORDS)) {
    const next = out ? `${out} ${w}` : w;
    if (next.length > PLACEHOLDER_CHARS - 1) {
      if (!out) out = w.slice(0, PLACEHOLDER_CHARS - 1);
      break;
    }
    out = next;
  }
  if (!out) return '';
  return out.length < plain.length ? `${out.replace(/[\s,.;:!?-]+$/, '')}…` : out;
}

/** The first message the user sent, from a replayed event log (one JSON event per line). A Grill me rule block is left out. */
export function firstUserText(events: string): string | null {
  for (const line of events.split('\n')) {
    if (!line.includes('"k":"user"')) continue;
    try {
      const e = JSON.parse(line) as { k?: unknown; text?: unknown };
      if (e.k === 'user' && typeof e.text === 'string' && e.text.trim()) {
        return grillOf(e.text).text;
      }
    } catch {
      /* a torn line: keep looking */
    }
  }
  return null;
}
