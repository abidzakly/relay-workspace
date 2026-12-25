import { dtw, mfcc, trimSilence } from './voiceDsp';

/**
 * The spoken commands Jarvis hears without the speech model. Each word (a built-in default or one the user typed) is a
 * handful of the user's own takes (MFCC templates); a short clip matches when its DTW distance to the closest take is
 * within the threshold learned from how alike the takes are. Trained on the server, matched in the browser on every
 * short phrase while Jarvis talks or is paused, so a "stop" acts at once.
 *
 * What a word does is its list: `stop` ends the conversation, `pause` pauses the reply, `continue` goes on from the cut
 * sentence, `skip` drops the rest and opens the mic. A word with no recording still works through the speech model.
 *
 * Measured with synthetic voices: repeats of the word 0 to 0.6, look-alike words ("top", "start", "shop" for "stop")
 * 1.1 to 1.4, other words 1.8 and up. Real voices vary more, so the threshold follows the user's own takes and is
 * capped; the speech model stays as the backup for a word the templates miss.
 */
export const COMMAND_ACTIONS = ['stop', 'pause', 'continue', 'skip'] as const;
export type CommandAction = (typeof COMMAND_ACTIONS)[number];

/** The built-in words of each action (English and Indonesian). The user adds their own in Settings → Voice. */
export const DEFAULT_COMMAND_WORDS: Record<CommandAction, readonly string[]> = {
  stop: ['stop', 'berhenti'],
  pause: ['pause', 'bentar', 'sebentar', 'tunggu'],
  continue: ['continue', 'lanjut', 'lanjutkan', 'go on'],
  skip: ['skip', 'my turn', 'giliran saya'],
};

/**
 * Built-in words of earlier releases that are no longer built in. Saved lists drop them once (settings version 2);
 * a word the user typed is never in here, so it stays.
 */
export const RETIRED_COMMAND_WORDS: readonly string[] = [
  'cukup',
  'sudah',
  'diam',
  'jeda',
  'terus',
  'resume',
  'lewati',
];

export type CommandLists = Record<CommandAction, readonly string[]>;

/** A word as the list keeps it: trimmed, lower case, single spaces. */
export const normalizeWord = (w: string): string => w.trim().toLowerCase().replace(/\s+/g, ' ');

/** The key of a word's recording and model: letters and digits, spaces as `_` ("giliran saya" → `giliran_saya`). */
export const commandSlug = (word: string): string =>
  normalizeWord(word)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30);

/** Every word of the lists once, with its action (the first list that has it wins), in list order. */
export function wordsOf(
  lists: CommandLists,
): { word: string; slug: string; action: CommandAction }[] {
  const seen = new Set<string>();
  const out: { word: string; slug: string; action: CommandAction }[] = [];
  for (const action of COMMAND_ACTIONS) {
    for (const raw of lists[action]) {
      const word = normalizeWord(raw);
      const slug = commandSlug(word);
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      out.push({ word, slug, action });
    }
  }
  return out;
}

export interface CommandModel {
  /** Takes x frames x coefficients. */
  templates: number[][][];
  /** Distance at or under this matches. */
  threshold: number;
}
/** One recorded word: what it is, what it does, and how it sounds. */
export interface CommandEntry extends CommandModel {
  word: string;
  action: CommandAction;
}
/** The recorded words, by slug. */
export type CommandModels = Record<string, CommandEntry>;

const MIN_TAKES = 3;
const MAX_TAKES = 8;
/** Never tighter than this (a near-identical set of takes would refuse the next normal one). */
const MIN_THRESHOLD = 0.8;
/** Never looser than this: past it other words start to match. */
const MAX_THRESHOLD = 2.2;
/** The best command must be this much closer than the next one, or the clip is too ambiguous to act on. */
const AMBIGUITY = 0.85;

export function trainCommand(clips: Float32Array[]): CommandModel {
  const feats = clips.map((c) => mfcc(trimSilence(c))).filter((f) => f.length >= 10);
  if (feats.length < MIN_TAKES) throw new Error(`need at least ${MIN_TAKES} usable takes`);
  const own = feats.map((f, i) =>
    Math.min(...feats.filter((_, j) => j !== i).map((o) => dtw(f, o))),
  );
  const mean = own.reduce((a, b) => a + b, 0) / own.length;
  const sd = Math.sqrt(own.reduce((a, b) => a + (b - mean) ** 2, 0) / own.length);
  return {
    templates: feats.slice(0, MAX_TAKES).map((f) => f.map((fr) => Array.from(fr))),
    threshold: Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, mean + 2 * sd + 0.3)),
  };
}

/** Templates as typed arrays, made once per load (the matcher runs on every short phrase). */
export type PreparedCommands = Record<
  string,
  { word: string; action: CommandAction; templates: Float32Array[][]; threshold: number }
>;
export function prepareCommands(m: CommandModels): PreparedCommands {
  const out: PreparedCommands = {};
  for (const [slug, c] of Object.entries(m)) {
    out[slug] = {
      word: c.word,
      action: c.action,
      templates: c.templates.map((t) => t.map((fr) => Float32Array.from(fr))),
      threshold: c.threshold,
    };
  }
  return out;
}

/** The command this clip is, among `actions`; null when none is close enough or two of different actions are as close. */
export function matchCommand(
  p: PreparedCommands,
  pcm: Float32Array,
  actions: readonly CommandAction[] = COMMAND_ACTIONS,
): { action: CommandAction; word: string; distance: number } | null {
  const f = mfcc(trimSilence(pcm));
  if (f.length < 10) return null;
  const scored = Object.values(p)
    .map((c) => ({
      action: c.action,
      word: c.word,
      distance: Math.min(...c.templates.map((t) => dtw(f, t))),
      threshold: c.threshold,
    }))
    .sort((a, b) => a.distance - b.distance);
  const best = scored[0];
  if (!best || !actions.includes(best.action) || best.distance > best.threshold) return null;
  // Two words that do the same thing ("stop" and "berhenti") are not ambiguous; stop against pause is.
  const other = scored.find((c) => c.action !== best.action);
  if (other && best.distance > other.distance * AMBIGUITY) return null;
  return { action: best.action, word: best.word, distance: best.distance };
}

/**
 * Models saved before words had their own recordings: `stop` ("stop"), `stopId` (the Indonesian stop word) and `resume`
 * ("lanjut"). Each becomes the word it was recorded for. Models already in the new shape pass through.
 */
export function migrateCommandModels(raw: unknown, stopWordId = 'berhenti'): CommandModels {
  if (!raw || typeof raw !== 'object') return {};
  const out: CommandModels = {};
  const legacy: Record<string, { word: string; action: CommandAction }> = {
    stop: { word: 'stop', action: 'stop' },
    stopId: { word: normalizeWord(stopWordId), action: 'stop' },
    resume: { word: 'lanjut', action: 'continue' },
  };
  for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
    const m = v as Partial<CommandEntry> | null;
    if (!m || !Array.isArray(m.templates) || typeof m.threshold !== 'number') continue;
    if (typeof m.word === 'string' && typeof m.action === 'string') {
      out[key] = m as CommandEntry;
    } else if (legacy[key]) {
      const l = legacy[key]!;
      out[commandSlug(l.word)] = { ...l, templates: m.templates, threshold: m.threshold };
    }
  }
  return out;
}

/** The models of the words still in the lists, with the action each word has there now. */
export function applyLists(models: CommandModels, lists: CommandLists): CommandModels {
  const out: CommandModels = {};
  for (const w of wordsOf(lists)) {
    const m = models[w.slug];
    if (m) out[w.slug] = { ...m, word: w.word, action: w.action };
  }
  return out;
}
