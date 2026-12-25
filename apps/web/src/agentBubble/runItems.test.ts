import { describe, expect, it } from 'vitest';
import type { BuildView, Job } from '@relay/shared';
import type { SessionView } from '@/lib/sessionApi';
import { DEFAULT_QUERY, type ListQuery } from '@/cockpit/listQuery';
import {
  attentionCount,
  BUILD_CHATS_MAX,
  filterRunItems,
  isStoppable,
  runItems,
  type RunItem,
} from './runItems';
import { isStoppedAgent } from './ChatsTab';

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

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

const diagnosis = {
  headline: 'h',
  cause: 'c',
  category: 'compile',
  where: [],
  steps: [],
  actions: [],
  generatedBy: { provider: 'x', model: 'y' },
};

const build = (id: string, job: Partial<Job>): BuildView =>
  ({
    job: {
      id,
      repoId: 'app',
      status: 'running',
      state: {},
      createdAt: NOW - 1000,
      updatedAt: NOW - 1000,
      finishedAt: null,
      ...job,
    },
    cancelling: false,
    queuePosition: null,
    artifacts: [],
    share: {},
  }) as unknown as BuildView;

describe('runItems', () => {
  it('groups by what waits for you, agents, builds, then terminals, newest first in each', () => {
    const items = runItems(
      [
        session('old-agent', { lastOutputAt: 5 }),
        session('shell', { kind: 'shell' }),
        session('asking', { waiting: true, asking: true }),
        session('new-agent', { lastOutputAt: 50 }),
      ],
      [build('ai', { state: { aiRetryOf: 'j0' } })],
      NOW,
    );
    expect(items.map((i) => [i.group, i.key])).toEqual([
      ['needsYou', 's:asking'],
      ['agents', 's:new-agent'],
      ['agents', 's:old-agent'],
      ['builds', 'b:ai'],
      ['terminals', 's:shell'],
    ]);
  });

  it('leaves out ended sessions and builds without AI', () => {
    const items = runItems(
      [
        session('gone', { state: 'exited', exitCode: 0 }),
        session('paused', { state: 'exited', restorable: true }),
      ],
      [build('plain', {}), build('verify', { status: 'queued', state: { verifyOf: 'j1' } })],
      NOW,
    );
    expect(items.map((i) => i.key)).toEqual(['b:verify']);
  });

  it('keeps diagnosis chats of failed builds from the last week, newest few, and never stoppable', () => {
    const failed = (id: string, ago: number) =>
      build(id, {
        status: 'failed',
        state: { aiDiagnosis: diagnosis },
        updatedAt: NOW - ago,
        finishedAt: NOW - ago,
      });
    const items = runItems(
      [],
      [
        failed('recent', DAY),
        failed('stale', 8 * DAY),
        build('no-diagnosis', { status: 'failed', finishedAt: NOW }),
        ...Array.from({ length: BUILD_CHATS_MAX }, (_, i) => failed(`more-${i}`, 2 * DAY + i)),
      ],
      NOW,
    );
    expect(items).toHaveLength(BUILD_CHATS_MAX);
    expect(items[0]!.key).toBe('c:recent');
    expect(items.some((i) => i.key === 'c:stale')).toBe(false);
    expect(items.every((i) => !isStoppable(i))).toBe(true);
  });

  it('counts agents that need you and finished turns not seen yet', () => {
    expect(
      attentionCount([
        session('a', { waiting: true, asking: true }),
        session('b', { waiting: true, asking: false }),
        session('c', { waiting: true, asking: false, seen: true }),
        session('d', { state: 'running' }),
      ]),
    ).toBe(2);
  });
});

describe('filterRunItems', () => {
  const items = runItems(
    [
      session('alpha', { kind: 'claude', lastOutputAt: 30, startedAt: 1 }),
      session('beta', { kind: 'codex', lastOutputAt: 40, startedAt: 2 }),
      session('term', { kind: 'shell' }),
    ],
    [build('b1', { state: { aiAssist: {} } as Job['state'] })],
    NOW,
  );
  const q = (over: Partial<ListQuery> = {}): ListQuery => ({ ...DEFAULT_QUERY, ...over });
  const label = (it: RunItem) => ('session' in it ? it.session.id : `build ${it.build.job.id}`);
  const keys = (list: readonly RunItem[]) => list.map((it) => it.key);

  it('keeps everything, in the groups order, with no query', () => {
    expect(keys(filterRunItems(items, q(), (it) => ({ label: label(it) })))).toEqual(keys(items));
  });

  it('searches builds by name, and hides them under a session-only filter', () => {
    expect(
      keys(filterRunItems(items, q({ text: 'build' }), (it) => ({ label: label(it) }))),
    ).toEqual(['b:b1']);
    expect(
      keys(filterRunItems(items, q({ kind: ['codex'] }), (it) => ({ label: label(it) }))),
    ).toEqual(['s:beta']);
  });

  it('sorts inside each group, never across them', () => {
    const sorted = filterRunItems(items, q({ sort: 'name' }), (it) => ({ label: label(it) }));
    expect(keys(sorted)).toEqual(['s:alpha', 's:beta', 'b:b1', 's:term']);
  });
});

describe('isStoppedAgent', () => {
  it('takes paused and ended agents outside the chats, not terminals or running ones', () => {
    expect(isStoppedAgent(session('a', { state: 'exited', restorable: true }))).toBe(true);
    expect(isStoppedAgent(session('b', { state: 'exited', exitCode: 0 }))).toBe(true);
    expect(isStoppedAgent(session('c', { state: 'exited', kind: 'shell' }))).toBe(false);
    expect(isStoppedAgent(session('d', { state: 'running' }))).toBe(false);
  });
});
