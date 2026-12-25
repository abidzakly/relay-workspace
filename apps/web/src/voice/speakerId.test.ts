import { describe, expect, it } from 'vitest';
import { cosine, embedWith, fbank, FBANK_BINS, trimQuiet } from './speakerId';

const tone = (hz: number, seconds: number, amp = 0.3) =>
  Float32Array.from(
    { length: Math.round(seconds * 16_000) },
    (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / 16_000),
  );

describe('fbank', () => {
  it('makes Kaldi-shaped frames: 25 ms windows every 10 ms, 80 bins', () => {
    const { data, frames } = fbank(tone(440, 1));
    expect(frames).toBe(1 + Math.floor((16_000 - 400) / 160));
    expect(data.length).toBe(frames * FBANK_BINS);
  });
  it('is mean-normalised per bin over the clip', () => {
    const { data, frames } = fbank(tone(300, 0.5));
    for (const b of [0, 10, 79]) {
      let m = 0;
      for (let f = 0; f < frames; f++) m += data[f * FBANK_BINS + b]!;
      expect(Math.abs(m / frames)).toBeLessThan(1e-3);
    }
  });
  it('puts a tone into the bins around its frequency', () => {
    // Before normalisation the energy peak follows the tone: compare a low and a high tone frame by frame.
    const low = fbank(Float32Array.from([...tone(200, 0.3), ...tone(3000, 0.3)]));
    const at = (f: number) => {
      let best = 0;
      for (let b = 1; b < FBANK_BINS; b++)
        if (low.data[f * FBANK_BINS + b]! > low.data[f * FBANK_BINS + best]!) best = b;
      return best;
    };
    expect(at(5)).toBeLessThan(at(low.frames - 5));
  });
});

describe('trimQuiet', () => {
  it('drops silence around the speech', () => {
    const pcm = new Float32Array(16_000 * 2);
    pcm.set(tone(500, 0.5), 16_000);
    const t = trimQuiet(pcm);
    expect(t.length).toBeGreaterThan(16_000 * 0.5);
    expect(t.length).toBeLessThan(16_000 * 0.7);
  });
});

describe('embedWith', () => {
  it('returns a unit-length embedding from the model', async () => {
    const e = await embedWith(
      async () => Float32Array.from({ length: 256 }, (_, i) => i % 7),
      tone(400, 1),
    );
    expect(e).toHaveLength(256);
    expect(Math.abs(cosine(e!, e!) - 1)).toBeLessThan(1e-6);
    expect(Math.hypot(...e!)).toBeCloseTo(1, 3);
  });
  it('refuses a clip with too little speech', async () => {
    expect(await embedWith(async () => new Float32Array(256), tone(400, 0.2))).toBeNull();
  });
});
