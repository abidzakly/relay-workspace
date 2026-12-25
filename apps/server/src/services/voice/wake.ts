import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { cosine, dtw, embedding, mfcc, rms, trimSilence } from './dsp';

/**
 * The custom wake phrase, trained on the user's own clips and matched locally (MFCC + dynamic time warping).
 * "Training" keeps a few template clips plus the distance the user's own repeats reach, so the threshold fits
 * this voice and this microphone. No cloud, no model download.
 */
export interface WakeModel {
  phrase: string;
  templates: number[][][]; // clips x frames x coefficients
  /** A window scores as the phrase when its distance to the templates is at most this. */
  threshold: number;
  /** The sound gate as the consistency test tuned it (from the user's real tries and speech without the name). */
  gate?: number;
}

const MAX_TEMPLATES = 8;
const MIN_CLIPS = 3;

export function trainWake(phrase: string, clips: Float32Array[]): WakeModel {
  const feats = clips.map((c) => mfcc(trimSilence(c))).filter((f) => f.length >= 20);
  if (feats.length < MIN_CLIPS)
    throw new Error(`need at least ${MIN_CLIPS} usable clips of the phrase`);
  // Leave-one-out distances of the user's own repeats set the threshold.
  const own: number[] = [];
  for (let i = 0; i < feats.length; i++) {
    const ds = feats.filter((_, j) => j !== i).map((o) => dtw(feats[i]!, o));
    own.push(Math.min(...ds));
  }
  const mean = own.reduce((a, b) => a + b, 0) / own.length;
  const sd = Math.sqrt(own.reduce((a, b) => a + (b - mean) ** 2, 0) / own.length);
  const picked = feats.slice(0, MAX_TEMPLATES);
  return {
    phrase,
    templates: picked.map((f) => f.map((fr) => Array.from(fr))),
    // A loose gate, not a verdict: the words are confirmed by the speech model afterwards. It follows the
    // user's own repeats (real clips differ by 1.3 to 2.0), so it has no fixed cap.
    threshold: Math.max(0.9, mean + 3 * sd + 0.25),
  };
}

/** Score an utterance (already cut at silence) against the phrase: lower is closer. */
export function wakeDistance(model: WakeModel, pcm: Float32Array): number {
  const f = mfcc(trimSilence(pcm));
  if (f.length < 20) return Infinity;
  const tmpl = model.templates.map((t) => t.map((fr) => Float32Array.from(fr)));
  return Math.min(...tmpl.map((t) => dtw(f, t)));
}

const gates = new WeakMap<WakeModel, number>();

/**
 * The loose sound gate: the larger of the trained threshold and 1.6x the farthest nearest-neighbour distance among
 * the stored templates. Derived from the templates so models trained with the old 1.05 cap loosen without retraining.
 */
export function gateThreshold(model: WakeModel): number {
  if (model.gate !== undefined) return model.gate;
  const hit = gates.get(model);
  if (hit !== undefined) return hit;
  const t = model.templates.map((x) => x.map((fr) => Float32Array.from(fr)));
  let far = 0;
  if (t.length >= 2) {
    for (let i = 0; i < t.length; i++) {
      const nn = Math.min(...t.filter((_, j) => j !== i).map((o) => dtw(t[i]!, o)));
      far = Math.max(far, nn);
    }
  }
  const g = Math.max(model.threshold, far * 1.6);
  gates.set(model, g);
  return g;
}

/**
 * Tunes the sound gate from the consistency test: loose enough for every real try (with 10% room), and otherwise
 * tightened toward the closest speech without the name, so fewer ordinary words reach the speech model.
 */
export function tuneGate(model: WakeModel, hits: number[], misses: number[]): WakeModel {
  const h = hits.filter(Number.isFinite);
  const m = misses.filter(Number.isFinite);
  const current = gateThreshold(model);
  const needed = h.length ? Math.max(...h) * 1.1 : 0;
  const tight = m.length ? Math.min(current, Math.min(...m) * 0.95) : current;
  return { ...model, gate: Math.max(needed, tight, model.threshold * 0.8) };
}

/** Could this utterance be the phrase? Loose on purpose; a false yes only costs one speech-model look. */
export function wakeGate(model: WakeModel, pcm: Float32Array): { pass: boolean; distance: number } {
  const distance = wakeDistance(model, pcm);
  return { pass: distance <= gateThreshold(model), distance };
}

export function isWake(model: WakeModel, pcm: Float32Array): boolean {
  return wakeDistance(model, pcm) <= model.threshold;
}

export function saveWake(file: string, m: WakeModel): void {
  writeFileSync(file, JSON.stringify(m), { mode: 0o600 });
}
export function loadWake(file: string): WakeModel | undefined {
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as WakeModel) : undefined;
}

/** The voice lock: the enrolled voice's average embedding. */
export interface VoicePrint {
  centroid: number[];
  /** Cosine similarity at or above this passes. */
  threshold: number;
}

export function enrolVoice(clips: Float32Array[]): VoicePrint {
  const embs = clips.filter((c) => rms(c) > 0.003).map((c) => embedding(trimSilence(c)));
  if (embs.length < MIN_CLIPS)
    throw new Error(`need at least ${MIN_CLIPS} usable clips to enrol a voice`);
  const d = embs[0]!.length;
  const centroid = new Array<number>(d).fill(0);
  for (const e of embs) for (let i = 0; i < d; i++) centroid[i]! += e[i]! / embs.length;
  const sims = embs.map((e) => cosine(e, centroid));
  const lo = Math.min(...sims);
  return { centroid, threshold: Math.max(0.5, lo - 0.03) };
}

export function verifyVoice(print: VoicePrint, pcm: Float32Array): { ok: boolean; score: number } {
  const score = cosine(embedding(trimSilence(pcm)), print.centroid);
  return { ok: score >= print.threshold, score };
}

export function saveVoicePrint(file: string, p: VoicePrint): void {
  writeFileSync(file, JSON.stringify(p), { mode: 0o600 });
}
export function loadVoicePrint(file: string): VoicePrint | undefined {
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as VoicePrint) : undefined;
}
