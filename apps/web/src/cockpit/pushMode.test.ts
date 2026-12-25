import { describe, expect, it } from 'vitest';
import type { WsStatusView } from '@relay/shared';
import { leaseRefused, mrPushPlan, pushPlan, shellQuote } from './pushMode';

const st = (over: Partial<WsStatusView>): WsStatusView => ({
  branch: 'feat/x',
  upstream: 'origin/feat/x',
  ahead: 0,
  behind: 0,
  head: 'abc1234',
  dirty: [],
  ...over,
});

describe('pushPlan', () => {
  it('has nothing to push when up to date or only behind', () => {
    expect(pushPlan(st({})).mode).toBe('none');
    expect(pushPlan(st({ behind: 3 })).mode).toBe('none');
    expect(pushPlan(undefined).mode).toBe('none');
    expect(pushPlan(st({ branch: null, ahead: 2 })).mode).toBe('none');
  });

  it('pushes a new branch with upstream', () => {
    expect(pushPlan(st({ upstream: null, ahead: 1 }))).toMatchObject({
      mode: 'new',
      command: 'git push -u origin HEAD',
    });
  });

  it('fast-forwards when only ahead', () => {
    expect(pushPlan(st({ ahead: 2 }))).toMatchObject({
      mode: 'push',
      command: 'git push -u origin HEAD',
    });
  });

  it('force pushes a diverged branch with a lease on the tracking ref', () => {
    expect(pushPlan(st({ ahead: 17, behind: 4 }))).toMatchObject({
      mode: 'force',
      ahead: 17,
      behind: 4,
      command: "git push --force-with-lease='refs/heads/feat/x' origin HEAD:'refs/heads/feat/x'",
    });
  });

  it('uses the restack lease tip on its own branch', () => {
    const mr = { repoId: 'r', iid: 188, restackLease: { branch: 'feat/x', tip: '074c5a93' } };
    expect(pushPlan(st({ ahead: 17, behind: 4 }), mr)).toMatchObject({
      command:
        "git push --force-with-lease='refs/heads/feat/x':074c5a93 origin HEAD:'refs/heads/feat/x'",
    });
    // Rewritten before a fetch showed it behind: still a force push.
    expect(pushPlan(st({ ahead: 3 }), mr).mode).toBe('force');
    // The lease of another branch does not apply.
    const other = { ...mr, restackLease: { branch: 'feat/y', tip: '074c5a93' } };
    expect(pushPlan(st({ ahead: 3 }), other).mode).toBe('push');
  });
});

describe('mrPushPlan', () => {
  const mr = { repoId: 'r', iid: 190 };

  it('calls a diverged branch without a restack lease stale, not a force push', () => {
    expect(mrPushPlan(st({ ahead: 2, behind: 4 }), mr)).toEqual({
      mode: 'stale',
      ahead: 2,
      behind: 4,
    });
    const other = { ...mr, restackLease: { branch: 'feat/y', tip: '074c5a93' } };
    expect(mrPushPlan(st({ ahead: 2, behind: 4 }), other).mode).toBe('stale');
  });

  it('force pushes a branch the restack rewrote', () => {
    const leased = { ...mr, restackLease: { branch: 'feat/x', tip: '074c5a93' } };
    expect(mrPushPlan(st({ ahead: 2, behind: 4 }), leased).mode).toBe('force');
    expect(mrPushPlan(st({ ahead: 2 }), leased).mode).toBe('force');
  });

  it('keeps plain pushes and new branches as they are', () => {
    expect(mrPushPlan(st({ ahead: 2 }), mr).mode).toBe('push');
    expect(mrPushPlan(st({ upstream: null, ahead: 1 }), mr).mode).toBe('new');
    expect(mrPushPlan(st({ behind: 3 }), mr).mode).toBe('none');
  });
});

describe('shellQuote', () => {
  it('quotes braces and single quotes', () => {
    expect(shellQuote("a/{MO}b'c")).toBe("'a/{MO}b'\\''c'");
  });
});

describe('leaseRefused', () => {
  it('spots a stale lease', () => {
    expect(leaseRefused(' ! [rejected]        HEAD -> x (stale info)')).toBe(true);
    expect(leaseRefused('fatal: could not read Username')).toBe(false);
  });
});
