import type { ClipKind } from '@/lib/voiceApi';
import { trimQuiet } from '../speakerId';

/** Why a recorded take is not kept (the user records it again). */
export type ClipProblem = 'quiet' | 'loud' | 'short' | 'long';

const SR = 16_000;
/** A take whose loudest 10 ms is below this is too far from the microphone (or the wrong microphone). */
const MIN_PEAK = 0.02;
/** More than this share of samples at full scale: the microphone clipped, the voice is distorted. */
const MAX_CLIPPED = 0.002;

/** Speech length limits per kind, in seconds: the name is a word or two, a sentence takes a breath. */
const LIMITS = { wake: { min: 0.25, max: 2.5 }, voice: { min: 1.5, max: 12 } } as const;

/** Checks one take before it is saved; null = fine. */
export function clipProblem(pcm: Float32Array, clipKind: ClipKind): ClipProblem | null {
  // The command words are short, like the name.
  const kind = clipKind === 'voice' ? 'voice' : 'wake';
  if (pcm.length === 0) return 'quiet';
  let clipped = 0;
  for (const x of pcm) if (Math.abs(x) >= 0.99) clipped++;
  if (clipped / pcm.length > MAX_CLIPPED) return 'loud';
  let peak = 0;
  for (let i = 0; i + 160 <= pcm.length; i += 160) {
    let e = 0;
    for (let j = i; j < i + 160; j++) e += pcm[j]! * pcm[j]!;
    peak = Math.max(peak, Math.sqrt(e / 160));
  }
  if (peak < MIN_PEAK) return 'quiet';
  const speech = trimQuiet(pcm).length / SR;
  if (speech < LIMITS[kind].min) return 'short';
  if (speech > LIMITS[kind].max) return 'long';
  return null;
}

/** Cuts a long recording into the windows the listener would check (it never checks more than 2.5 s at once). */
export function windows(pcm: Float32Array, seconds = 2.5): Float32Array[] {
  const n = Math.round(seconds * SR);
  const out: Float32Array[] = [];
  for (let s = 0; s < pcm.length; s += n) {
    const w = pcm.subarray(s, Math.min(pcm.length, s + n));
    if (w.length >= SR * 0.4) out.push(w);
  }
  return out;
}

/** The consistency test passes with at least this many of the name tries heard as you, and no false wake. */
export const TEST_TRIES = 5;
export const TEST_PASS = 4;

export interface TryResult {
  wake: boolean;
  /** The name was heard (the voice lock may still have refused it). */
  named: boolean;
  distance: number | null;
  score: number;
  heard?: string;
}

/** The numbers the server tunes from: every try's sound distance; voice scores only where the name was heard. */
export function calibrationOf(tries: TryResult[], misses: (number | null)[]) {
  return {
    hits: tries.map((t) => ({ distance: t.distance, score: t.named ? t.score : null })),
    misses: misses.map((distance) => ({ distance })),
  };
}

export const passed = (tries: TryResult[], falseWakes: number): boolean =>
  tries.filter((t) => t.wake).length >= TEST_PASS && falseWakes === 0;
