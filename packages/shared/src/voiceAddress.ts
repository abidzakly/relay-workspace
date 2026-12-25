/**
 * Calling Jarvis by name, like "Hey Siri": while Jarvis talks, thinks or is paused, only a transcript that addresses
 * it ("Hey Jarvis", "Ok Jarvis", "Jarvis", then maybe a command or a request) interrupts. Pure, shared by the server
 * (which reads the clip) and the browser (which decides what the words after the name do).
 */

const lev = (a: string, b: string): number => {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length]!;
};

/** Lower-case, no accents, no punctuation; spelling variants folded (j/y, v/f/w, ph/f, c/k, double letters). */
export function foldName(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/ph/g, 'f')
    .replace(/[jy]/g, 'j')
    .replace(/[vw]/g, 'f')
    .replace(/c(?=[aou])|ck|q/g, 'k')
    .replace(/(.)\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

const allowed = (len: number) => (len <= 4 ? 1 : Math.floor(len * 0.34));

/** Where the name is in the folded tokens: the window [start, end), or null. */
function findName(tokens: string[], name: string): { start: number; end: number } | null {
  const want = foldName(name).replace(/ /g, '');
  if (!want) return null;
  // Whole-name windows over 1 to 3 consecutive tokens ("jar vis", "mang jarwis").
  for (let i = 0; i < tokens.length; i++) {
    let joined = '';
    for (let n = 0; n < 3 && i + n < tokens.length; n++) {
      joined += tokens[i + n]!;
      if (lev(joined, want) <= allowed(want.length)) return { start: i, end: i + n + 1 };
    }
  }
  return null;
}

/** Does the transcript contain the wake name, allowing for how speech models spell it? */
export function matchesName(transcript: string, name: string): boolean {
  const said = foldName(transcript);
  return !!said && findName(said.split(' '), name) !== null;
}

/** The words people put before a name they call: "hey", "ok", "oke", "hai", "halo". */
const CALL_WORDS = new Set([
  'hey',
  'hei',
  'hej',
  'hai',
  'hi',
  'halo',
  'helo',
  'ok',
  'oke',
  'okay',
  'okej',
]);

/** The name without a leading "hey" / "ok" of its own ("Hey Jarvis" → "Jarvis"), so every form is heard. */
export function coreName(wakePhrase: string): string {
  const words = wakePhrase.trim().split(/\s+/);
  return words.length > 1 && CALL_WORDS.has(foldName(words[0]!))
    ? words.slice(1).join(' ')
    : wakePhrase.trim();
}

/**
 * Words of Jarvis's own reply leaking into the microphone may come before the call in the clip; more than this and it
 * is a sentence that happens to hold the name, not a call.
 */
export const MAX_LEAD_WORDS = 3;

/**
 * Is this transcript a call ("Hey Jarvis", "Ok Jarvis, stop", "Jarvis buka overview")? Returns what follows the
 * name (`rest`, punctuation trimmed, "" for the name alone), or null when it does not address Jarvis.
 */
export function splitAddress(transcript: string, wakePhrase: string): { rest: string } | null {
  const raw = transcript.trim().split(/\s+/).filter(Boolean);
  // One folded token per raw word (a word of only punctuation folds to "").
  const folded = raw.map((w) => foldName(w).replace(/ /g, ''));
  const keep = folded.map((f, i) => ({ f, i })).filter((x) => x.f);
  const hit = findName(
    keep.map((x) => x.f),
    coreName(wakePhrase),
  );
  if (!hit) return null;
  let lead = hit.start;
  if (lead > 0 && CALL_WORDS.has(keep[lead - 1]!.f)) lead--;
  if (lead > MAX_LEAD_WORDS) return null;
  const after = keep[hit.end - 1]!.i + 1;
  const rest = raw
    .slice(after)
    .join(' ')
    .replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '');
  return { rest };
}

/**
 * Is what was heard Jarvis's own reply coming back through the speakers? Only when the reply says the name itself.
 * "Hey Jarvis" / "Ok Jarvis" is never an echo (Jarvis does not call itself); the bare name is, and so is a stretch
 * where almost every word is a word of the reply ("I'm Jarvis, your assistant"). The user's "Jarvis, stop" over a
 * reply that says both "stop" and "Jarvis" is the rare price.
 */
export function echoesReply(heard: string, reply: string, wakePhrase: string): boolean {
  if (!reply || !matchesName(reply, coreName(wakePhrase))) return false;
  const all = foldName(heard).split(' ').filter(Boolean);
  if (all.length === 0) return false;
  if (all.some((w) => CALL_WORDS.has(w))) return false;
  const mine = new Set(foldName(reply).split(' '));
  return all.filter((w) => mine.has(w)).length / all.length >= 0.75;
}
