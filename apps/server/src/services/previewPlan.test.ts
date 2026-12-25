import { afterEach, describe, expect, it } from 'vitest';
import { makeCtx, repoBody, TOKEN, type TestCtx } from '../testing/ctx';
import { upsertMrSummaries } from './mrStore';
import {
  listPreviewCandidates,
  orderForMerge,
  parseOriginBranches,
  plainBranches,
  resolvePreviewItems,
  resolvePreviewMrs,
  type PreviewBranchRow,
  type PreviewMrRow,
} from './previewPlan';

const sha = (c: string) => c.repeat(40);
const row = (iid: number, branch: string, head: string, commits: string[]): PreviewMrRow => ({
  iid,
  title: branch,
  branch,
  draft: false,
  hasConflicts: false,
  webUrl: null,
  headSha: head,
  commits,
});

describe('orderForMerge', () => {
  it('puts a stack parent before its child even when the child has the lower number', () => {
    const parent = row(9, 'parent', sha('a'), [sha('a')]);
    const child = row(3, 'child', sha('b'), [sha('b'), sha('a')]);
    const out = orderForMerge([child, parent]);
    expect(out.map((r) => r.iid)).toEqual([9, 3]);
    expect(out[1]?.parentBranch).toBe('parent');
  });

  it('orders independent MRs by number', () => {
    const a = row(5, 'a', sha('a'), [sha('a')]);
    const b = row(2, 'b', sha('b'), [sha('b')]);
    expect(orderForMerge([a, b]).map((r) => r.iid)).toEqual([2, 5]);
  });

  it('treats unknown commit lists as independent', () => {
    const a = { ...row(5, 'a', sha('a'), []), commits: null };
    const b = { ...row(2, 'b', sha('b'), []), commits: null };
    expect(orderForMerge([a, b]).map((r) => r.iid)).toEqual([2, 5]);
  });
});

const ctxs: TestCtx[] = [];
afterEach(() => {
  for (const c of ctxs.splice(0)) c.cleanup();
});

const mr = (iid: number, sourceBranch: string, over: Record<string, unknown> = {}) => ({
  iid,
  gitlabId: iid * 10,
  title: `MR ${iid}`,
  state: 'opened',
  draft: false,
  hasConflicts: false,
  mergeStatus: null,
  sourceBranch,
  targetBranch: 'main',
  author: 'ana',
  assignees: [],
  reviewers: [],
  webUrl: null,
  createdAt: 1,
  updatedAt: 1,
  mergedAt: null,
  descriptionNotionId: null,
  headPipeline: null,
  ...over,
});

/** A repo `app-a` on `main` with open MRs !1 (feat-a) and !2 (feat-b), and !3 targeting another branch. */
function setup(): TestCtx {
  const ctx = makeCtx();
  ctxs.push(ctx);
  ctx.store.createRepo(repoBody({ reviewers: ['ana'] }) as never, TOKEN);
  upsertMrSummaries(
    ctx.app,
    'app-a',
    [mr(1, 'feat-a'), mr(2, 'feat-b'), mr(3, 'feat-c', { targetBranch: 'release' })] as never,
    1,
  );
  return ctx;
}

const b = (name: string, over: Partial<PreviewBranchRow> = {}): PreviewBranchRow => ({
  name,
  protected: false,
  merged: false,
  committedAt: null,
  ...over,
});

describe('plainBranches', () => {
  it('drops the base, merged, protected, MR and unsafe branches, oldest first', () => {
    const out = plainBranches(
      [
        b('main'),
        b('done', { merged: true }),
        b('release', { protected: true }),
        b('feat-a'),
        b('-bad'),
        b('new', { committedAt: 300 }),
        b('old', { committedAt: 100 }),
        b('undated'),
      ],
      'main',
      new Set(['feat-a']),
    );
    expect(out.map((r) => r.name)).toEqual(['old', 'new', 'undated']);
  });
});

describe('parseOriginBranches', () => {
  it('reads name and commit time, and skips HEAD', () => {
    expect(parseOriginBranches('HEAD\t0\nfeat/x\t1700000000\n\n')).toEqual([
      { name: 'feat/x', protected: false, merged: false, committedAt: 1_700_000_000_000 },
    ]);
  });
});

describe('listPreviewCandidates', () => {
  it('lists the open MRs on the base first, then the plain branches', async () => {
    const ctx = setup();
    const out = await listPreviewCandidates(ctx.app, ctx.store, 'app-a', async () => ({
      source: 'gitlab',
      branches: [b('main'), b('feat-a'), b('feat-c', { committedAt: 5 }), b('spike')],
    }));
    expect(out.branchesSource).toBe('gitlab');
    expect(out.items.map((i) => [i.kind, i.iid, i.branch, i.order])).toEqual([
      ['mr', 1, 'feat-a', 1],
      ['mr', 2, 'feat-b', 2],
      // Its MR targets another branch: here it is a plain branch.
      ['branch', null, 'feat-c', 3],
      ['branch', null, 'spike', 4],
    ]);
  });

  it('lists the MRs alone without a branch lister', async () => {
    const ctx = setup();
    const out = await listPreviewCandidates(ctx.app, ctx.store, 'app-a');
    expect(out.branchesSource).toBe('none');
    expect(out.items.every((i) => i.kind === 'mr')).toBe(true);
  });
});

describe('resolvePreviewItems', () => {
  it('keeps the order sent and treats an MR source branch as that MR', () => {
    const ctx = setup();
    const out = resolvePreviewItems(ctx.app, ctx.store, 'app-a', [
      { kind: 'branch', name: 'spike' },
      { kind: 'mr', iid: 2 },
      { kind: 'branch', name: 'feat-a' },
    ]);
    expect(out).toEqual([
      { iid: null, branch: 'spike', title: '' },
      { iid: 2, branch: 'feat-b', title: 'MR 2' },
      { iid: 1, branch: 'feat-a', title: 'MR 1' },
    ]);
  });

  it('refuses an MR that is not open, the base, a duplicate and an unsafe name', () => {
    const ctx = setup();
    const r = (picks: Parameters<typeof resolvePreviewItems>[3]) => () =>
      resolvePreviewItems(ctx.app, ctx.store, 'app-a', picks);
    expect(r([{ kind: 'mr', iid: 3 }])).toThrow(/Not open on main: !3/);
    expect(r([{ kind: 'branch', name: 'main' }])).toThrow(/is the base/);
    expect(
      r([
        { kind: 'mr', iid: 1 },
        { kind: 'branch', name: 'feat-a' },
      ]),
    ).toThrow(/picked twice/);
    expect(r([{ kind: 'branch', name: '-x' }])).toThrow(/cannot be used/);
  });

  it('the older mrIids form merges in Relay order', () => {
    const ctx = setup();
    expect(resolvePreviewMrs(ctx.app, ctx.store, 'app-a', [2, 1]).map((i) => i.iid)).toEqual([
      1, 2,
    ]);
  });
});
