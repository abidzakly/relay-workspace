import { describe, expect, it } from 'vitest';
import { replyGeneratedBy } from './ReplyBy';

describe('replyGeneratedBy', () => {
  const own = { kind: 'claude' as const, id: 'claude:w', label: 'Work' };
  it("falls back to the session's agent and names a pass", () => {
    expect(
      replyGeneratedBy({ agent: null, model: 'claude-opus-5-5', effort: 'high', at: 9 }, own),
    ).toEqual({
      engine: 'claude_cli',
      model: 'claude-opus-5-5',
      effort: 'high',
      account: { id: 'claude:w', label: 'Work' },
      at: 9,
    });
  });
  it("leaves the CLI's own login unnamed and an unknown model as the default", () => {
    expect(
      replyGeneratedBy({ agent: { kind: 'cursor', label: 'Cursor' }, model: null }, own),
    ).toEqual({
      engine: 'cursor_cli',
      model: 'default',
    });
  });
  it('is null without any agent', () => {
    expect(replyGeneratedBy({ agent: null, model: 'm' }, null)).toBeNull();
  });
});
