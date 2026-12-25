import { describe, expect, it } from 'vitest';
import { micLevel, normalise, playbackLevel, setMicLevel, smooth } from './voiceLevel';

describe('voiceLevel', () => {
  it('scales speech RMS into 0..1 and clamps it', () => {
    expect(normalise(0.05, 12)).toBeCloseTo(0.6);
    expect(normalise(0.5, 12)).toBe(1);
    expect(normalise(-1, 12)).toBe(0);
  });

  it('rises faster than it falls', () => {
    const up = smooth(0, 1);
    const down = 1 - smooth(1, 0);
    expect(up).toBeGreaterThan(down);
  });

  it('follows the microphone', () => {
    for (let i = 0; i < 10; i++) setMicLevel(0.08);
    expect(micLevel()).toBeGreaterThan(0.9);
    for (let i = 0; i < 40; i++) setMicLevel(0);
    expect(micLevel()).toBeLessThan(0.05);
  });

  it('has no playback level without an analyser', () => {
    expect(playbackLevel()).toBeNull();
  });
});
