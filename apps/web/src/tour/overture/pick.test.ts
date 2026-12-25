import { describe, expect, it } from 'vitest';
import { pickOverture } from './pick';

const base = { webgl: true, still: false, tier: 'high' as const };

describe('pickOverture', () => {
  it('flies through the workspace on a capable machine', () => {
    expect(pickOverture(base)).toBe('workspace');
    expect(pickOverture({ ...base, tier: 'medium' })).toBe('workspace');
  });
  it('falls back to the card without WebGL, with reduced motion or Lightweight mode', () => {
    expect(pickOverture({ ...base, webgl: false })).toBe('card');
    expect(pickOverture({ ...base, still: true })).toBe('card');
  });
  it('gives a weak machine the card', () => {
    expect(pickOverture({ ...base, tier: 'low' })).toBe('card');
  });
});
