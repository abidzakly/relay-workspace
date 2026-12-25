import { foldName, splitAddress } from '@relay/shared';

/** The lines Jarvis says when it hears its name, under `voice.wake` (a fresh wake) and `voice.wakeBarge` (a cut-off). */
export const WAKE_KEYS = ['w1', 'w2', 'w3', 'w4'] as const;
export const BARGE_KEYS = ['b1', 'b2', 'b3'] as const;
export type WakeKey = (typeof WAKE_KEYS)[number];
export type BargeKey = (typeof BARGE_KEYS)[number];

/**
 * Which set: `wake` when the name woke Jarvis from idle, `barge` when it cut a reply off or ended a pause (shorter,
 * so the user can talk at once).
 */
export type WakeLineKind = 'wake' | 'barge';

/** A random key of `keys`, never `last` (when there is another to pick). */
export function pickLine<K extends string>(
  keys: readonly K[],
  last: K | null,
  rand: () => number = Math.random,
): K {
  const pool = keys.length > 1 ? keys.filter((k) => k !== last) : keys;
  return pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))]!;
}

/**
 * What was heard while Jarvis said its reply to the name (the microphone keeps recording then), minus that line's
 * echo at the start and a call by name ("Jarvis, stop" said over it is "stop"). "" when only the echo or the name
 * was heard.
 */
export function withoutAck(heard: string, line: string, wakePhrase: string): string {
  const mine = new Set(foldName(line).split(' ').filter(Boolean));
  const raw = heard.trim().split(/\s+/).filter(Boolean);
  let i = 0;
  while (
    i < raw.length &&
    foldName(raw[i]!)
      .split(' ')
      .every((w) => !w || mine.has(w))
  )
    i++;
  let rest = raw
    .slice(i)
    .join(' ')
    .replace(/^[\s\p{P}]+/u, '');
  const call = splitAddress(rest, wakePhrase);
  if (call) rest = call.rest;
  return rest.trim();
}
