import { describe, expect, it } from 'vitest';
import { benchLinkOf, benchPath, benchSessionNote, benchSignature } from './benchTools';
import type { Finding } from './testBench';

const f = (id: string, status: Finding['status'], createdAt: number) =>
  ({ id, status, severity: 'major', title: `t-${id}`, createdAt }) as Finding;

describe('bench tools', () => {
  it('reads a bench path back into its link', () => {
    const link = { repoId: 'app-1', branch: 'Improvement/CRD-1/A/{MO}x' };
    expect(benchLinkOf(benchPath(link))).toEqual(link);
    expect(benchLinkOf('/test-bench/app?branch=a#x')).toBeNull();
    expect(benchLinkOf('https://evil/test-bench/app?branch=a')).toBeNull();
    expect(benchLinkOf(null)).toBeNull();
  });

  it('lists open work first and says whether the tools exist', () => {
    const note = benchSessionNote(
      { repoId: 'app', branch: 'b' },
      [f('done', 'wontfix', 1), f('new', 'open', 3), f('old', 'open', 2)],
      false,
    );
    const lines = note.split('\n').filter((l) => /^- \w+ \[/.test(l));
    expect(lines).toEqual([
      '- old [major] open: t-old',
      '- new [major] open: t-new',
      '- done [major] wontfix: t-done',
    ]);
    expect(note).not.toContain('mcp__test_bench');
    expect(benchSessionNote({ repoId: 'app', branch: 'b' }, [], true)).toContain(
      '(no findings yet)',
    );
  });

  it('changes its signature only when the list does', () => {
    const a = [f('1', 'open', 1), f('2', 'open', 2)];
    expect(benchSignature(a)).toBe(benchSignature([...a].reverse()));
    expect(benchSignature(a)).not.toBe(benchSignature([f('1', 'wontfix', 1), f('2', 'open', 2)]));
  });
});
