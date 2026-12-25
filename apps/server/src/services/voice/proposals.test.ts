import { describe, expect, it } from 'vitest';
import { Proposals } from './proposals';

const p = { summary: { en: 'a', id: 'b' }, run: async () => 'ok' };

describe('Proposals', () => {
  it('hands a proposal over once', () => {
    const x = new Proposals();
    x.set(p);
    expect(x.take()).toBe(p);
    expect(x.take()).toBeNull();
  });
  it('a new proposal replaces the old, and an old one expires', () => {
    let t = 0;
    const x = new Proposals(1000, () => t);
    x.set(p);
    const q = { ...p };
    x.set(q);
    expect(x.take()).toBe(q);
    x.set(p);
    t = 1001;
    expect(x.take()).toBeNull();
  });
});
