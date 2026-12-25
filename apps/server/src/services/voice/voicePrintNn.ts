import { existsSync, readFileSync, writeFileSync } from 'node:fs';

/**
 * The voice lock with the neural speaker model. The browser turns each clip into a 256-number embedding (WeSpeaker,
 * see `apps/web/src/voice/speakerId.ts`); the enrolled voice is the average direction of the enrolment clips, and a
 * new clip passes when its cosine to it reaches the threshold. Measured on synthetic voices: the same voice scores
 * about 0.75 against its centroid, other voices about 0.2.
 */
export interface NnVoicePrint {
  kind: 'nn';
  centroid: number[];
  /** Cosine at or above this passes. */
  threshold: number;
  /** How the enrolled name clips scored against the centroid (for calibration later). */
  own: number[];
}

export const SPEAKER_DIM = 256;
/** Never stricter than this (a short "Jarvis" scores lower than a sentence) nor looser than the floor. */
const MAX_THRESHOLD = 0.55;
const MIN_THRESHOLD = 0.3;
const MIN_EMBEDDINGS = 3;

export const cosine = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let d = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    d += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return d / (Math.sqrt(na * nb) || 1);
};

const clamp = (x: number) => Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, x));

/** The value at the given share of the sorted list (0.1 = the 10th percentile). */
const quantile = (xs: number[], q: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))]!;
};

/**
 * Enrols from every clip's embedding (name clips and read sentences). The threshold sits a margin below what the
 * user's own name clips reach, since the name is what the lock hears at wake time. Each name clip is scored against
 * the centroid of the others (leave one out), so the threshold is not flattered by the clip itself.
 */
export function enrolNn(nameEmbs: number[][], sentenceEmbs: number[][]): NnVoicePrint {
  const all = [...nameEmbs, ...sentenceEmbs].filter((e) => e.length === SPEAKER_DIM);
  if (all.length < MIN_EMBEDDINGS)
    throw new Error(`need at least ${MIN_EMBEDDINGS} clips with a voice embedding`);
  const mean = (es: number[][]) => {
    const c = new Array<number>(SPEAKER_DIM).fill(0);
    for (const e of es) for (let i = 0; i < SPEAKER_DIM; i++) c[i]! += e[i]! / es.length;
    return c;
  };
  const centroid = mean(all);
  const names = nameEmbs.filter((e) => e.length === SPEAKER_DIM);
  const probe = names.length ? names : all;
  const own = probe.map((e) => {
    const rest = all.filter((x) => x !== e);
    return cosine(e, rest.length ? mean(rest) : centroid);
  });
  return { kind: 'nn', centroid, threshold: clamp(quantile(own, 0.1) - 0.05), own };
}

export function verifyNn(p: NnVoicePrint, emb: number[]): { ok: boolean; score: number } {
  const score = cosine(emb, p.centroid);
  return { ok: score >= p.threshold, score };
}

/**
 * The consistency test tunes the lock with the user's own name tries: when a real try scored under the threshold,
 * the threshold moves just under it (never below the floor), so the voice the test proved is let in.
 */
export function tuneNn(p: NnVoicePrint, hitScores: number[]): NnVoicePrint {
  if (hitScores.length === 0) return p;
  const low = quantile(hitScores, 0.2) - 0.03;
  return { ...p, threshold: clamp(Math.min(p.threshold, low)) };
}

export function saveNnPrint(file: string, p: NnVoicePrint): void {
  writeFileSync(file, JSON.stringify(p), { mode: 0o600 });
}
export function loadNnPrint(file: string): NnVoicePrint | undefined {
  if (!existsSync(file)) return undefined;
  try {
    const p = JSON.parse(readFileSync(file, 'utf8')) as NnVoicePrint;
    return p.kind === 'nn' && p.centroid?.length === SPEAKER_DIM ? p : undefined;
  } catch {
    return undefined;
  }
}

/** A clip's embedding as the browser sent it: 256 finite numbers, or undefined. */
export function validEmbedding(e: unknown): number[] | undefined {
  return Array.isArray(e) &&
    e.length === SPEAKER_DIM &&
    e.every((v) => typeof v === 'number' && Number.isFinite(v))
    ? (e as number[])
    : undefined;
}
