import {
  COMMAND_ACTIONS,
  DEFAULT_COMMAND_WORDS,
  normalizeWord,
  type CommandAction,
  type CommandLists,
} from '@relay/shared';

/** The built-in words, for when the settings have not loaded yet. */
export const DEFAULT_LISTS: CommandLists = DEFAULT_COMMAND_WORDS;

/**
 * Spellings the speech model often writes for a built-in word ("stop" comes out as "stock", "lanjut" as "lanjot").
 * Only the built-in words have them; a word the user typed must be heard as typed.
 */
const HEARD_AS: Record<string, string> = {
  stop: 'st?o+p+s?|stock|stuck',
  lanjut: 'lanjut|lanjot',
  lanjutkan: 'lanjut(?:kan)?|lanjot',
  'shut up': 'shut up',
};

const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');

/** Most words a command transcript may have (the command plus some of Jarvis's own words leaking in). */
export const COMMAND_MAX_WORDS = 4;

/** Words of the lists, as one expression each, longest first so "giliran saya" is tried before "saya". */
function matcherOf(words: readonly string[]): RegExp | null {
  const parts = [...new Set(words.map(normalizeWord).filter(Boolean))]
    .sort((a, b) => b.length - a.length)
    .map((w) => HEARD_AS[w] ?? escape(w));
  return parts.length
    ? new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${parts.join('|')})(?![\\p{L}\\p{N}])`, 'iu')
    : null;
}

/**
 * What a short transcript commands: `stop` (end), `pause` (hold the reply), `continue` (go on from the cut
 * sentence), `skip` (drop the rest, my turn), or null when it is not a command. A command is a few words at most:
 * a long sentence that happens to hold "stop" is not one. "shut up" always stops.
 */
export function classifyCommand(text: string, lists: CommandLists): CommandAction | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > COMMAND_MAX_WORDS) return null;
  if (/\bshut up\b/i.test(text)) return 'stop';
  for (const action of COMMAND_ACTIONS) {
    if (matcherOf(lists[action])?.test(text)) return action;
  }
  return null;
}
