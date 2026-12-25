import { describe, expect, it } from 'vitest';
import {
  changesGitState,
  hasMergedPr,
  hasUnshipped,
  compareByShip,
  parsePrUrls,
  relayShipInstruction,
  shipStatus,
  tasksShipComplete,
} from './chatShip';
import type { CockpitSession } from './cockpit';

const base = (patch: Partial<CockpitSession> = {}): CockpitSession =>
  ({
    id: 'chat-1',
    workspaceId: 'relay--chats',
    kind: 'claude',
    title: 'Test',
    state: 'idle',
    waiting: true,
    asking: false,
    seen: true,
    exitCode: null,
    startedAt: 1,
    lastOutputAt: 2,
    cols: 80,
    rows: 24,
    ...patch,
  }) as CockpitSession;

describe('parsePrUrls', () => {
  it('finds GitHub and GitLab URLs', () => {
    const text =
      'https://github.com/acme/relay-workspace/pull/42 and https://gitlab.example.com/group/repo/-/merge_requests/7';
    const urls = parsePrUrls(text);
    expect(urls).toHaveLength(2);
    expect(urls[0]).toMatchObject({
      provider: 'github',
      repo: 'acme/relay-workspace',
      number: 42,
    });
    expect(urls[1]).toMatchObject({ provider: 'gitlab', number: 7 });
  });
});

describe('shipStatus', () => {
  it('puts closed PR in needs-you', () => {
    const s = base({
      ship: {
        prs: [
          {
            provider: 'github',
            repo: 'o/r',
            number: 1,
            url: 'https://github.com/o/r/pull/1',
            state: 'closed',
            checkedAt: 1,
          },
        ],
      },
    });
    expect(shipStatus(s)).toBe('needs-you');
  });

  it('respects doneAt for unshipped', () => {
    const s = base({
      ship: {
        prs: [],
        unshipped: { repo: 'o/r', dir: '/tmp', dirty: true, ahead: 1 },
        doneAt: 99,
      },
    });
    expect(shipStatus(s)).toBe('done');
  });

  it('sorts by group then startedAt', () => {
    const running = base({ state: 'running', waiting: false, startedAt: 10 });
    const done = base({ startedAt: 100 });
    expect(compareByShip(running, done)).toBeLessThan(0);
  });
});

describe('tasksShipComplete', () => {
  it('blocks when PR open', () => {
    const s = base({
      tasks: { done: 3, total: 3, current: null },
      ship: {
        prs: [
          {
            provider: 'github',
            repo: 'o/r',
            number: 1,
            url: 'https://github.com/o/r/pull/1',
            state: 'open',
            checkedAt: 1,
          },
        ],
      },
    });
    expect(tasksShipComplete(s)).toBe(false);
  });
});

describe('relayShipInstruction', () => {
  it('mentions merge', () => {
    expect(relayShipInstruction()).toMatch(/Merge PR/);
  });
});

describe('changesGitState', () => {
  it('re-checks git after a push, a pull or a PR merge, not after a read', () => {
    for (const c of [
      'git push -u origin HEAD',
      'cd x && git pull --ff-only',
      'gh pr merge 3 --merge',
      'git checkout main',
    ]) {
      expect(changesGitState(c), c).toBe(true);
    }
    expect(changesGitState('git status')).toBe(false);
    expect(changesGitState('git log --oneline')).toBe(false);
  });
});

describe('hasUnshipped / hasMergedPr', () => {
  const merged = {
    provider: 'github' as const,
    repo: 'o/r',
    number: 2,
    url: 'https://github.com/o/r/pull/2',
    state: 'merged' as const,
    checkedAt: 1,
  };
  it('ignores a clean or dismissed state', () => {
    expect(hasUnshipped({ prs: [] })).toBe(false);
    expect(
      hasUnshipped({ prs: [], unshipped: { repo: 'o/r', dir: '/t', dirty: false, ahead: 0 } }),
    ).toBe(false);
    expect(
      hasUnshipped({
        prs: [],
        unshipped: { repo: 'o/r', dir: '/t', dirty: true, ahead: 0 },
        doneAt: 5,
      }),
    ).toBe(false);
    expect(
      hasUnshipped({ prs: [], unshipped: { repo: 'o/r', dir: '/t', dirty: false, ahead: 2 } }),
    ).toBe(true);
  });
  it('knows a chat that already shipped a PR', () => {
    expect(hasMergedPr({ prs: [merged] })).toBe(true);
    expect(hasMergedPr({ prs: [] })).toBe(false);
  });
});
