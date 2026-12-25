import { describe, expect, it } from 'vitest';
import { needsAllow } from './actionsAllow';

const reply = (text: string, mode?: 'acceptEdits') => ({
  kind: 'reply' as const,
  label: 'L',
  text,
  ...(mode ? { mode } : {}),
});

describe('needsAllow', () => {
  it('switches only in Chat mode, only for replies', () => {
    expect(needsAllow(reply('Go ahead and make that change.'), 'ask')).toBe(true);
    expect(needsAllow(reply('Go ahead and make that change.'), 'plan')).toBe(false);
    expect(needsAllow(reply('Go ahead and make that change.'), 'acceptEdits')).toBe(false);
    expect(needsAllow({ kind: 'run', label: 'L', command: 'ls' }, 'ask')).toBe(false);
  });

  it('trusts the agent’s flag, else reads the text', () => {
    expect(needsAllow(reply('Sounds good.', 'acceptEdits'), 'ask')).toBe(true);
    expect(needsAllow(reply('Fix the warnings too.'), 'ask')).toBe(true);
    expect(needsAllow(reply('Lanjutkan.'), 'ask')).toBe(true);
    expect(needsAllow(reply('Why does it fail?'), 'ask')).toBe(false);
    expect(needsAllow(reply('Explain the second option.'), 'ask')).toBe(false);
  });
});
