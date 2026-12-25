import type { Card, FindingStatus } from '@relay/shared';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { acChecks, testFindings } from '../../db/schema';
import { memDb } from '../../testing/memDb';
import { TestBenchService } from './testBench';

const REPO = 'app';
const BRANCH = 'feat/x';

/** A bench on `feat/x` whose card is `c`, with findings written straight into the DB. */
function make() {
  const store = memDb();
  const bench = new TestBenchService({
    store,
    config: {} as never,
    notion: {} as never,
    headOf: () => Promise.resolve(null),
  });
  vi.spyOn(bench, 'cardOf').mockReturnValue({ id: 'c' } as Card);
  const add = (id: string, status: FindingStatus, parentId: string | null = null) =>
    store.db
      .insert(testFindings)
      .values({
        id,
        cardId: 'c',
        repoId: REPO,
        branch: BRANCH,
        title: id,
        severity: 'major',
        acKey: null,
        source: 'human',
        status,
        parentId,
        fixCommitSha: status === 'fixed' ? 'abc' : null,
        createdAt: 1,
        updatedAt: 1,
      })
      .run();
  const status = (id: string) => bench.finding(id).status;
  const pass = (id: string) =>
    bench.setCheck(REPO, BRANCH, { target: `finding:${id}`, state: 'pass', note: '' });
  const fail = (id: string) =>
    bench.setCheck(REPO, BRANCH, { target: `finding:${id}`, state: 'fail', note: '' });
  const tick = (id: string) =>
    store.db
      .select()
      .from(acChecks)
      .where(and(eq(acChecks.cardId, 'c'), eq(acChecks.target, `finding:${id}`)))
      .get()?.state;
  return { bench, add, status, pass, fail, tick };
}

describe('closing follow-ups closes their parents', () => {
  it('verifies every ancestor of a chain once its last follow-up passes', async () => {
    const b = make();
    b.add('a', 'fixed');
    await b.fail('a');
    b.add('b', 'fixed', 'a');
    await b.fail('b');
    b.add('c', 'fixed', 'b');
    await b.pass('c');
    expect([b.status('c'), b.status('b'), b.status('a')]).toEqual([
      'verified',
      'verified',
      'verified',
    ]);
    // Their own retests did fail: the ticks stay.
    expect([b.tick('a'), b.tick('b')]).toEqual(['fail', 'fail']);
  });

  it('waits for every sibling follow-up', async () => {
    const b = make();
    b.add('a', 'fixed');
    b.add('b1', 'fixed', 'a');
    b.add('b2', 'open', 'a');
    await b.pass('b1');
    expect(b.status('a')).toBe('fixed');
    b.bench.updateFinding('b2', { status: 'wontfix' });
    expect(b.status('a')).toBe('verified');
  });

  it("counts a follow-up closed as won't fix or verified", () => {
    const b = make();
    b.add('a', 'fixed');
    b.add('b', 'open', 'a');
    b.bench.updateFinding('b', { status: 'wontfix' });
    expect(b.status('a')).toBe('verified');

    b.add('p', 'fixed');
    b.add('q', 'open', 'p');
    b.bench.updateFinding('q', { status: 'verified' });
    expect(b.status('p')).toBe('verified');
  });

  it('leaves a parent that is not waiting for its retest', () => {
    const b = make();
    b.add('a', 'fixing');
    b.add('b', 'open', 'a');
    b.bench.updateFinding('b', { status: 'wontfix' });
    expect(b.status('a')).toBe('fixing');
  });

  it('keeps the parent closed when a follow-up is reopened', () => {
    const b = make();
    b.add('a', 'fixed');
    b.add('b', 'open', 'a');
    b.bench.updateFinding('b', { status: 'wontfix' });
    b.bench.updateFinding('b', { status: 'open' });
    expect(b.status('a')).toBe('verified');
  });

  it('closes the parents already stuck at start', () => {
    const b = make();
    b.add('a', 'fixed');
    b.add('b', 'fixed', 'a');
    b.add('c', 'verified', 'b');
    b.add('x', 'fixed');
    b.add('y', 'verified', 'x');
    b.add('z', 'open', 'x');
    b.bench.closeStuckParents();
    expect([b.status('a'), b.status('b'), b.status('x')]).toEqual([
      'verified',
      'verified',
      'fixed',
    ]);
  });
});
