import { describe, expect, it } from 'vitest';
import { calibrationOf, clipProblem, passed, windows } from './quality';

const voice = (seconds: number, amp = 0.2) =>
  Float32Array.from(
    { length: Math.round(seconds * 16_000) },
    (_, i) => amp * Math.sin(i / 5) * (1 + Math.sin(i / 900)),
  );
const padded = (pcm: Float32Array) => {
  const out = new Float32Array(pcm.length + 16_000);
  out.set(pcm, 8000);
  return out;
};

describe('clipProblem', () => {
  it('keeps a normal name take and a normal sentence', () => {
    expect(clipProblem(padded(voice(0.8)), 'wake')).toBeNull();
    expect(clipProblem(padded(voice(3)), 'voice')).toBeNull();
  });
  it('flags a take that is too quiet', () => {
    expect(clipProblem(padded(voice(0.8, 0.005)), 'wake')).toBe('quiet');
    expect(clipProblem(new Float32Array(0), 'wake')).toBe('quiet');
  });
  it('flags clipping', () => {
    expect(
      clipProblem(padded(voice(0.8, 3).map((x) => Math.max(-1, Math.min(1, x)))), 'wake'),
    ).toBe('loud');
  });
  it('flags takes that are too short or too long for their kind', () => {
    expect(clipProblem(padded(voice(0.1)), 'wake')).toBe('short');
    expect(clipProblem(padded(voice(3)), 'wake')).toBe('long');
    expect(clipProblem(padded(voice(0.8)), 'voice')).toBe('short');
  });
});

describe('windows', () => {
  it('cuts a sentence into 2.5 s windows and drops a tiny tail', () => {
    const w = windows(new Float32Array(16_000 * 5 + 1000));
    expect(w.map((x) => x.length)).toEqual([40_000, 40_000]);
  });
});

describe('test verdict and calibration', () => {
  const hit = { wake: true, named: true, distance: 1, score: 0.7 };
  const miss = { wake: false, named: false, distance: 3, score: 0 };
  it('passes with 4 of 5 and no false wake', () => {
    expect(passed([hit, hit, hit, hit, miss], 0)).toBe(true);
    expect(passed([hit, hit, hit, miss, miss], 0)).toBe(false);
    expect(passed([hit, hit, hit, hit, hit], 1)).toBe(false);
  });
  it('sends voice scores only for tries where the name was heard', () => {
    expect(calibrationOf([hit, miss], [2, null])).toEqual({
      hits: [
        { distance: 1, score: 0.7 },
        { distance: 3, score: null },
      ],
      misses: [{ distance: 2 }, { distance: null }],
    });
  });
});
