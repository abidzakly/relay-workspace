import { describe, expect, it } from 'vitest';
import type { SessionView } from '@/lib/sessionApi';
import { mentionAt, splitMentions } from './mentionParse';
import { mentionSessionsOf } from './useSessionMention';

const s = (o: Partial<SessionView>): SessionView =>
  ({
    id: 'aaaaaaaa-1',
    title: 'A',
    kind: 'claude',
    state: 'running',
    waiting: false,
    startedAt: 1,
    lastOutputAt: null,
    ...o,
  }) as SessionView;

describe('session mentions in text', () => {
  it('opens the session list after @session:', () => {
    expect(mentionAt('see @session:fix', 16)?.mode).toBe('session');
  });

  it('splits a session token out as one piece, punctuation left out', () => {
    expect(splitMentions('ask @session:fix-login-0a1b2c3d, ok')).toEqual([
      { text: 'ask ' },
      { session: 'fix-login-0a1b2c3d', raw: '@session:fix-login-0a1b2c3d' },
      { text: ', ok' },
    ]);
  });

  it('leaves a token that does not end with a short id as text', () => {
    expect(splitMentions('@session:abc')).toEqual([{ text: '@session:abc' }]);
  });
});

describe('mentionSessionsOf', () => {
  it('lists agents and chats that have not ended, the active first', () => {
    const out = mentionSessionsOf(
      [
        s({
          id: 'idle0000-1',
          title: 'Idle',
          waiting: true,
          asking: false,
          seen: true,
          startedAt: 9,
        }),
        s({ id: 'work0000-1', title: 'Working', startedAt: 1 }),
        s({ id: 'asks0000-1', title: 'Asks', waiting: true, startedAt: 2 }),
        s({ id: 'paus0000-1', title: 'Paused', state: 'exited', restorable: true, startedAt: 10 }),
        s({ id: 'gone0000-1', title: 'Ended', state: 'exited' }),
        s({ id: 'shel0000-1', title: 'Shell', kind: 'shell' }),
        s({ id: 'self0000-1', title: 'Me' }),
      ],
      { exclude: 'self0000-1', where: () => 'relay' },
    );
    expect(out.map((x) => x.title)).toEqual(['Working', 'Asks', 'Idle', 'Paused']);
    expect(out[0]).toMatchObject({
      token: '@session:working-work0000',
      state: 'working',
      where: 'relay',
    });
  });
});
