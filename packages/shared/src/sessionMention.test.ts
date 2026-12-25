import { describe, expect, it } from 'vitest';
import { extractSessionMentions, sessionMentionToken, sessionShortId } from './mention';

describe('session mentions', () => {
  it('makes a token from the title and the short id', () => {
    expect(sessionMentionToken('Fix the login (iOS)!', 'f23f5a01-e76a-422f')).toBe(
      '@session:fix-the-login-ios-f23f5a01',
    );
    expect(sessionMentionToken('???', 'abcdef12-3')).toBe('@session:abcdef12');
    expect(sessionShortId('ab-cd-ef12-34')).toBe('abcdef12');
  });

  it('reads the mentions back, deduped, punctuation left out', () => {
    const t =
      'See @session:fix-login-f23f5a01, and @session:f23f5a01. Also (@session:other-0a1b2c3d) not x@session:nope-11111111';
    expect(extractSessionMentions(t)).toEqual([
      { label: 'fix-login-f23f5a01', shortId: 'f23f5a01' },
      { label: 'other-0a1b2c3d', shortId: '0a1b2c3d' },
    ]);
  });

  it('round-trips a made token', () => {
    const tok = sessionMentionToken('Board agent cell', '9e8d7c6b-aaaa');
    expect(extractSessionMentions(`go ${tok} now`)[0]?.shortId).toBe('9e8d7c6b');
  });

  it('skips a label whose last part is not a short id', () => {
    expect(extractSessionMentions('@session:abc-defghijk1')).toEqual([]);
  });
});
