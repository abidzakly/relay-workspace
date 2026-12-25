import { describe, expect, it } from 'vitest';
import type {
  BranchBulkDeleteResult,
  BranchDeleteResult,
  ConnectionTestResult,
} from '@relay/shared';
import {
  branchDeleted,
  branchesDeleted,
  connectionTested,
  jobToast,
  unlessDryRun,
} from './actionToasts';
import type { ToastSay } from './queryClient';

const call = (fn: unknown, data: unknown, vars?: unknown) =>
  (fn as (d: unknown, v: unknown) => ToastSay | null)(data, vars);

const deleted = (state: 'deleted' | 'simulated' | 'skipped'): BranchDeleteResult => ({
  local: { state },
  remote: { state: 'skipped' },
  sha: null,
});

describe('action toasts', () => {
  it('stays quiet on a dry run', () => {
    const say = unlessDryRun(() => 'Merged');
    expect(call(say, { dryRun: true })).toBeNull();
    expect(call(say, { dryRun: false })).toBe('Merged');
  });

  it("shares the job's toast id", () => {
    expect(
      call(
        jobToast(() => 'Build started'),
        { job: { id: 'j9' } },
      ),
    ).toEqual({
      type: 'info',
      title: 'Build started',
      id: 'job:j9',
    });
  });

  it('shows a failed connection test as an error', () => {
    const r = {
      ok: false,
      summary: { pass: 1, warn: 0, fail: 2, skip: 0 },
    } as ConnectionTestResult;
    expect(call(connectionTested, r)).toMatchObject({ type: 'error' });
    expect(call(connectionTested, { ...r, ok: true })).toMatchObject({ title: expect.any(String) });
  });

  it('says nothing for a simulated branch delete, and warns on a partial one', () => {
    expect(call(branchDeleted, deleted('simulated'), { branch: 'x' })).toBeNull();
    expect(typeof call(branchDeleted, deleted('deleted'), { branch: 'x' })).toBe('string');
    const partial: BranchDeleteResult = {
      ...deleted('deleted'),
      remote: { state: 'failed', code: 'e', message: 'm' },
    };
    expect(call(branchDeleted, partial, { branch: 'x' })).toMatchObject({ type: 'warning' });
  });

  it('counts a bulk delete and flags the ones left', () => {
    const item = (state: 'done' | 'skipped', result: BranchDeleteResult | null) => ({
      branch: 'b',
      state,
      code: null,
      message: null,
      forceable: false,
      result,
    });
    const some: BranchBulkDeleteResult = {
      items: [item('done', deleted('deleted')), item('skipped', null)],
    };
    expect(call(branchesDeleted, some)).toMatchObject({ type: 'warning' });
    expect(call(branchesDeleted, { items: [item('skipped', null)] })).toMatchObject({
      type: 'error',
    });
    expect(call(branchesDeleted, { items: [item('done', deleted('simulated'))] })).toBeNull();
  });
});
