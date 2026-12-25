import { describe, expect, it } from 'vitest';
import { Segmenter, TALK_PHRASE_MAX_MS, type Phrase } from './segmenter';

const FRAME_MS = 128; // 2048 samples at 16 kHz
const frame = () => new Float32Array(2048);

/** Feeds `ms` of frames at `level` (and maybe a few louder or quieter), returning the phrases that came out. */
function feed(s: Segmenter, ms: number, level: (i: number) => number, talking: boolean): Phrase[] {
  const out: Phrase[] = [];
  for (let i = 0; i < ms / FRAME_MS; i++) {
    const p = s.push(frame(), level(i), FRAME_MS, talking);
    if (p) out.push(p);
  }
  return out;
}

describe('Segmenter', () => {
  it('cuts a phrase said in a quiet room at its silence', () => {
    const s = new Segmenter();
    feed(s, 2000, () => 0.003, false);
    const out = [...feed(s, 640, () => 0.1, false), ...feed(s, 1000, () => 0.003, false)];
    expect(out).toHaveLength(1);
    expect(out[0]!.spokeMs).toBeGreaterThanOrEqual(640);
    expect(out[0]!.talking).toBe(false);
  });

  it('while Jarvis talks, its leak alone is not a phrase', () => {
    const s = new Segmenter();
    feed(s, 2000, () => 0.003, false);
    // Jarvis's voice in the mic: well above the quiet room, wobbling like speech.
    const out = feed(s, 6000, (i) => 0.04 + (i % 3) * 0.01, true);
    expect(out).toHaveLength(0);
  });

  it('a call said over Jarvis comes out as a short clip, soon', () => {
    const s = new Segmenter();
    feed(s, 2000, () => 0.003, false);
    feed(s, 3000, (i) => 0.04 + (i % 3) * 0.01, true);
    const out = [
      ...feed(s, 512, () => 0.2, true), // "Jarvis", close to the mic
      ...feed(s, 1500, (i) => 0.04 + (i % 3) * 0.01, true),
    ];
    expect(out).toHaveLength(1);
    expect(out[0]!.ms).toBeLessThanOrEqual(TALK_PHRASE_MAX_MS);
    expect(out[0]!.talking).toBe(true);
  });

  it('measured against the quiet room only (before), the leak kept every clip at its cap', () => {
    const s = new Segmenter();
    feed(s, 2000, () => 0.003, false);
    // The old path: Jarvis's leak treated as if nobody were talking.
    const out = feed(s, 6000, (i) => 0.04 + (i % 3) * 0.01, false);
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((p) => p.ms >= 2500)).toBe(true);
  });
});
