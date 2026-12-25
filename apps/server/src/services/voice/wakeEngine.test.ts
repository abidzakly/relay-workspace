import { describe, expect, it } from 'vitest';
import { matchesName } from './wakeEngine';
import { gateThreshold, trainWake, tuneGate } from './wake';
import { SAMPLE_RATE } from './dsp';

describe('matchesName', () => {
  it('accepts the name and how speech models spell it', () => {
    for (const t of [
      'Jarvis.',
      'hey jarvis',
      'Jervis',
      'Yarvis!',
      'jar vis',
      'Hey, Jarvis, are you there',
    ])
      expect(matchesName(t, 'Jarvis')).toBe(true);
  });
  it('rejects other words', () => {
    for (const t of ['Travis', 'hello there', 'service', '', 'Harvest the crops'])
      expect(matchesName(t, 'Jarvis')).toBe(false);
  });
  it('works for another name', () => {
    expect(matchesName('Hai Friday', 'Friday')).toBe(true);
    expect(matchesName('Hai Fred', 'Friday')).toBe(false);
  });
});

describe('wake gate threshold', () => {
  const tone = (f: number, seed: number) => {
    const out = new Float32Array(SAMPLE_RATE);
    for (let i = 0; i < out.length; i++)
      out[i] =
        0.4 * Math.sin((2 * Math.PI * f * i) / SAMPLE_RATE) * (1 + 0.1 * Math.sin(i / (50 + seed)));
    return out;
  };
  it('is not capped at 1.05 when the clips differ a lot', () => {
    const m = trainWake(
      'x',
      [300, 500, 800, 1300, 2100].map((f, i) => tone(f, i)),
    );
    expect(m.threshold).toBeGreaterThan(0.9);
    expect(gateThreshold(m)).toBeGreaterThanOrEqual(m.threshold);
  });
});

describe('tuneGate', () => {
  const model = { phrase: 'x', templates: [], threshold: 1 };
  it('lets every real try through, with room', () => {
    expect(tuneGate(model, [1.5, 2], [5]).gate).toBeCloseTo(2.2);
  });
  it('tightens toward speech without the name, never below the tries', () => {
    const g = tuneGate({ ...model, gate: 4 }, [1], [2]).gate!;
    expect(g).toBeCloseTo(1.9);
    expect(tuneGate({ ...model, gate: 4 }, [1.9], [1.5]).gate).toBeCloseTo(2.09);
  });
  it('is used by the gate once set', () => {
    expect(gateThreshold({ ...model, gate: 3.3 })).toBe(3.3);
  });
});
