import { describe, expect, it } from 'vitest';
import { cosine, enrolNn, SPEAKER_DIM, tuneNn, validEmbedding, verifyNn } from './voicePrintNn';

/** A voice: a fixed direction plus a little per-clip noise. */
const voice = (seed: number) => {
  let x = seed * 9301 + 49297;
  const rnd = () => ((x = (x * 9301 + 49297) % 233280) / 233280) * 2 - 1;
  const base = Array.from({ length: SPEAKER_DIM }, rnd);
  return (noise: number) => base.map((v) => v + noise * rnd());
};

describe('neural voice print', () => {
  const me = voice(1);
  const other = voice(2);
  const names = Array.from({ length: 10 }, () => me(0.8));
  const sentences = Array.from({ length: 5 }, () => me(0.5));
  const p = enrolNn(names, sentences);

  it('lets the enrolled voice in and keeps another voice out', () => {
    expect(verifyNn(p, me(0.8)).ok).toBe(true);
    expect(verifyNn(p, other(0.8)).ok).toBe(false);
  });
  it('keeps the threshold inside its bounds', () => {
    expect(p.threshold).toBeGreaterThanOrEqual(0.3);
    expect(p.threshold).toBeLessThanOrEqual(0.55);
    expect(p.own).toHaveLength(10);
  });
  it('needs a few embeddings', () => {
    expect(() => enrolNn([me(0.1)], [])).toThrow();
  });
  it('loosens to fit real test tries, never below the floor', () => {
    expect(tuneNn(p, [0.32, 0.6, 0.7]).threshold).toBeLessThan(p.threshold);
    expect(tuneNn(p, [0.01, 0.02]).threshold).toBe(0.3);
    expect(tuneNn(p, []).threshold).toBe(p.threshold);
  });
  it('accepts only well-formed embeddings', () => {
    expect(validEmbedding(me(0))).toHaveLength(SPEAKER_DIM);
    expect(validEmbedding([1, 2])).toBeUndefined();
    expect(validEmbedding(Array(SPEAKER_DIM).fill(Number.NaN))).toBeUndefined();
    expect(cosine([1, 0], [0, 1])).toBe(0);
  });
});
