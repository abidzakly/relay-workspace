import type { ComposerMode } from '@/lib/chatApi';

/**
 * The slash words that switch the composer's mode. A message that starts with one switches the mode on Send and sends
 * the rest; any other `/word` (an agent command such as `/compact`) goes to the agent unchanged.
 */
export const MODE_WORDS = {
  chat: 'ask',
  allow: 'acceptEdits',
  plan: 'plan',
  grill: 'grill',
} as const satisfies Record<string, ComposerMode>;

export type ModeWord = keyof typeof MODE_WORDS;

/** The cycle order of Shift+Tab, the same as the mode toggle. */
const CYCLE: readonly ComposerMode[] = ['ask', 'acceptEdits', 'plan', 'grill'];

const COMMAND = /^\/(chat|allow|plan|grill)(?=\s|$)/i;

/** The mode a message's first word asks for, and the message without it; null when it starts with no mode word. */
export function parseModeCommand(text: string): { mode: ComposerMode; rest: string } | null {
  const trimmed = text.trimStart();
  const m = COMMAND.exec(trimmed);
  if (!m) return null;
  const word = m[1]!.toLowerCase() as ModeWord;
  return { mode: MODE_WORDS[word], rest: trimmed.slice(m[0].length).trim() };
}

/** The mode after `m` in the cycle. */
export function nextMode(m: ComposerMode): ComposerMode {
  const at = CYCLE.indexOf(m);
  return CYCLE[(at + 1) % CYCLE.length]!;
}

/**
 * What the slash list offers for the text typed so far: the words a lone `/partial` at the very start can still
 * become. Null when the text is no such start (the list stays closed).
 */
export function slashMatches(text: string): ModeWord[] | null {
  const m = /^\/([a-z]*)$/i.exec(text);
  if (!m) return null;
  const partial = m[1]!.toLowerCase();
  const words = (Object.keys(MODE_WORDS) as ModeWord[]).filter((w) => w.startsWith(partial));
  return words.length > 0 ? words : null;
}
