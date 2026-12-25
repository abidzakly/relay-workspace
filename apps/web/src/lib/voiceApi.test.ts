import { describe, expect, it } from 'vitest';
import { downloadPercent } from './voiceApi';

describe('downloadPercent', () => {
  it('is the share received, floored, capped at 100', () => {
    expect(downloadPercent({ received: 250, total: 1000 })).toBe(25);
    expect(downloadPercent({ received: 999, total: 1000 })).toBe(99);
    expect(downloadPercent({ received: 2000, total: 1000 })).toBe(100);
  });
  it('is 0 while the size is unknown', () => {
    expect(downloadPercent({ received: 50, total: 0 })).toBe(0);
  });
});
