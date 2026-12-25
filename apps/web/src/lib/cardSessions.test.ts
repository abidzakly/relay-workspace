import { describe, expect, it } from 'vitest';
import { cardSessionsOf, sessionStateKey } from './mrSessions';
import type { SessionView } from './sessionApi';

const s = (o: Partial<SessionView>): SessionView =>
  ({
    id: 'aaaaaaaa',
    state: 'running',
    waiting: false,
    startedAt: 1,
    ...o,
  }) as SessionView;

describe('cardSessionsOf', () => {
  it('keeps the card sessions that have not ended, newest first', () => {
    const out = cardSessionsOf(
      [
        s({ id: 'old00000', cardId: 'c1', startedAt: 1 }),
        s({ id: 'new00000', cardId: 'c1', startedAt: 5 }),
        s({ id: 'paused00', cardId: 'c1', startedAt: 3, state: 'exited', restorable: true }),
        s({ id: 'gone0000', cardId: 'c1', startedAt: 9, state: 'exited' }),
        s({ id: 'other000', cardId: 'c2', startedAt: 9 }),
      ],
      'c1',
    );
    expect(out.map((x) => x.id)).toEqual(['new00000', 'paused00', 'old00000']);
  });
});

describe('sessionStateKey', () => {
  it('reads like the chip label', () => {
    expect(sessionStateKey(s({}))).toBe('working');
    expect(sessionStateKey(s({ waiting: true }))).toBe('needsYou');
    expect(sessionStateKey(s({ waiting: true, asking: false }))).toBe('done');
    expect(sessionStateKey(s({ waiting: true, asking: false, seen: true }))).toBe('idle');
    expect(sessionStateKey(s({ state: 'exited', restorable: true }))).toBe('paused');
  });
});
