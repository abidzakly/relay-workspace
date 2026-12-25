import { describe, expect, it } from 'vitest';
import { enrolVoice, isWake, trainWake, verifyVoice } from './wake';
import { SAMPLE_RATE } from './dsp';

/** A synthetic "word": a sequence of tone bursts (formant-like), optionally with a pitch and jitter. */
function word(freqs: number[], pitch = 1, seed = 1, seg = 0.12): Float32Array {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 0.04;
  const n = Math.floor(seg * SAMPLE_RATE);
  const out = new Float32Array(freqs.length * n + SAMPLE_RATE / 4);
  freqs.forEach((f, k) => {
    for (let i = 0; i < n; i++) {
      const t = i / SAMPLE_RATE;
      out[SAMPLE_RATE / 8 + k * n + i] =
        0.4 *
          (Math.sin(2 * Math.PI * f * pitch * t) +
            0.5 * Math.sin(2 * Math.PI * f * pitch * 2.1 * t)) +
        rnd();
    }
  });
  return out;
}

const PHRASE = [300, 900, 500, 1500, 700];
const OTHER = [1200, 400, 1800, 600, 2200];

describe('wake phrase', () => {
  const clips = [1, 2, 3, 4, 5].map((i) =>
    word(
      PHRASE.map((f) => f * (1 + i * 0.01)),
      1,
      i,
    ),
  );
  const model = trainWake('jarvis', clips);
  it('fires on the phrase and not on another word', () => {
    expect(isWake(model, word(PHRASE, 1, 9))).toBe(true);
    expect(isWake(model, word(OTHER, 1, 10))).toBe(false);
  });
  it('needs enough clips', () => {
    expect(() => trainWake('x', clips.slice(0, 2))).toThrow();
  });
});

describe('voice lock', () => {
  const mine = [1, 2, 3, 4].map((i) => word(PHRASE, 1, i));
  const print = enrolVoice(mine);
  it('accepts the enrolled voice', () => {
    expect(verifyVoice(print, word(PHRASE, 1, 20)).ok).toBe(true);
  });
  it('rejects a different voice', () => {
    expect(verifyVoice(print, word(PHRASE, 1.6, 21)).ok).toBe(false);
  });
});
