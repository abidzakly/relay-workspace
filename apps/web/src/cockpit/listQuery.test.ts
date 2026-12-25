import { describe, expect, it } from 'vitest';
import type { SessionView } from '@/lib/sessionApi';
import {
  activeCount,
  applyQuery,
  DEFAULT_QUERY,
  isFlat,
  matchSession,
  placeOf,
  statusOf,
  type ListQuery,
} from './listQuery';

const session = (id: string, over: Partial<SessionView> = {}): SessionView =>
  ({
    id,
    workspaceId: 'ws-1',
    kind: 'claude',
    title: id,
    state: 'idle',
    waiting: false,
    exitCode: null,
    startedAt: 1,
    lastOutputAt: 10,
    cols: 100,
    rows: 30,
    turn: null,
    ...over,
  }) as SessionView;

const q = (over: Partial<ListQuery> = {}): ListQuery => ({ ...DEFAULT_QUERY, ...over });
const ctx = (s: SessionView) => ({ label: s.title, placeName: null });
const ids = (list: readonly SessionView[]) => list.map((s) => s.id);

describe('statusOf', () => {
  it('reads paused and ended sessions as stopped, a starting one as working', () => {
    expect(statusOf(session('a', { state: 'exited', restorable: true }))).toBe('stopped');
    expect(statusOf(session('b', { state: 'exited', exitCode: 1 }))).toBe('stopped');
    expect(statusOf(session('c', { state: 'running', lastOutputAt: null }))).toBe('working');
    expect(statusOf(session('d', { state: 'running' }))).toBe('working');
    expect(statusOf(session('e', { waiting: true, asking: true }))).toBe('needs-you');
    expect(statusOf(session('f', { waiting: true, asking: false, seen: false }))).toBe('done');
    expect(statusOf(session('g'))).toBe('idle');
  });
});

describe('matchSession', () => {
  it('matches the name and the project or workspace name, case-insensitive', () => {
    const s = session('a', { title: 'Fix the Login page' });
    expect(matchSession(s, q({ text: 'login' }), ctx(s))).toBe(true);
    expect(
      matchSession(s, q({ text: 'mobile' }), { label: s.title, placeName: 'Mobile App' }),
    ).toBe(true);
    expect(matchSession(s, q({ text: 'billing' }), ctx(s))).toBe(false);
  });

  it('takes the message search hits only while message search is on', () => {
    const s = session('a', { title: 'Untitled' });
    const hits = new Set(['a']);
    expect(matchSession(s, q({ text: 'invoice', messages: true }), { ...ctx(s), hits })).toBe(true);
    expect(matchSession(s, q({ text: 'invoice' }), { ...ctx(s), hits })).toBe(false);
  });

  it('filters by status, kind and place', () => {
    const a = session('a', { kind: 'codex', workspaceId: 'ws-2' });
    expect(matchSession(a, q({ status: ['idle'] }), ctx(a))).toBe(true);
    expect(matchSession(a, q({ status: ['working'] }), ctx(a))).toBe(false);
    expect(matchSession(a, q({ kind: ['claude'] }), ctx(a))).toBe(false);
    expect(matchSession(a, q({ place: ['w:ws-2'] }), ctx(a))).toBe(true);
    expect(matchSession(a, q({ place: ['w:ws-1'] }), ctx(a))).toBe(false);
  });

  it('places a chat by its project, or in no project', () => {
    const inProject = session('a', { chat: { projectId: 'p1' } as SessionView['chat'] });
    const loose = session('b', { chat: { projectId: null } as unknown as SessionView['chat'] });
    expect(placeOf(inProject)).toBe('p:p1');
    expect(placeOf(loose)).toBe('p:none');
    expect(placeOf(session('c'))).toBe('w:ws-1');
  });
});

describe('applyQuery', () => {
  const list = [
    session('b', { title: 'beta', startedAt: 2, lastOutputAt: 50 }),
    session('a', { title: 'Alpha', startedAt: 3, lastOutputAt: 20 }),
    session('c', { title: 'gamma 10', startedAt: 1, lastOutputAt: 90 }),
    session('d', { title: 'gamma 9', startedAt: 4, lastOutputAt: 5 }),
  ];

  it('sorts by recent activity, name (numbers in order) and creation', () => {
    expect(ids(applyQuery(list, q({ sort: 'recent' }), ctx))).toEqual(['c', 'b', 'a', 'd']);
    expect(ids(applyQuery(list, q({ sort: 'name' }), ctx))).toEqual(['a', 'b', 'd', 'c']);
    expect(ids(applyQuery(list, q({ sort: 'created' }), ctx))).toEqual(['d', 'a', 'b', 'c']);
  });

  it('keeps only the matches', () => {
    expect(ids(applyQuery(list, q({ text: 'gamma', sort: 'name' }), ctx))).toEqual(['d', 'c']);
  });
});

describe('isFlat and activeCount', () => {
  it('goes flat while searching, unless the groups are kept', () => {
    expect(isFlat(q())).toBe(false);
    expect(isFlat(q({ text: 'x' }))).toBe(true);
    expect(isFlat(q({ text: 'x', grouping: 'groups' }))).toBe(false);
  });

  it('counts what differs from the defaults, not the search text', () => {
    expect(activeCount(q({ text: 'x' }))).toBe(0);
    expect(activeCount(q({ sort: 'name', status: ['idle', 'done'], messages: true }))).toBe(4);
  });
});
