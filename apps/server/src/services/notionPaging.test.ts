import { describe, expect, it } from 'vitest';
import { markdownHeadings, pageMarkdown } from './notionPaging';

const long = (n: number, tag: string) =>
  Array.from({ length: n }, (_, i) => `${tag} line ${i}`).join('\n');

describe('pageMarkdown', () => {
  it('returns a short page whole', () => {
    expect(pageMarkdown('# A\nbody')).toEqual({ ok: true, text: '# A\nbody' });
  });

  it('lists headings outside code fences with their offsets', () => {
    const md = '# Title\ntext\n```\n# not a heading\n```\n## Part\n### Sub';
    const h = markdownHeadings(md);
    expect(h.map((x) => x.text)).toEqual(['Title', 'Part', 'Sub']);
    expect(md.slice(h[1]!.offset).startsWith('## Part')).toBe(true);
  });

  it('cuts parts on line boundaries and chains them through offset to the end', () => {
    const md = `# Doc\n${long(3000, 'x')}`;
    let offset: number | undefined;
    let seen = '';
    for (let i = 0; i < 20; i++) {
      const r = pageMarkdown(md, { offset, size: 20_000 });
      if (!r.ok) throw new Error(r.error);
      const body = r.text.split('\n---\n')[1]!;
      seen += `${body}\n`;
      const next = /offset=(\d+)/.exec(r.text.split('\n---\n')[2]!);
      if (!next) break;
      offset = Number(next[1]);
      expect(md[offset - 1]).toBe('\n');
    }
    expect(seen.trimEnd()).toBe(md);
  });

  it('reads one section up to the next heading of the same level', () => {
    const md = `# Doc\n## A\n${long(10, 'a')}\n### A1\na1\n## B\nb body`;
    const r = pageMarkdown(md, { section: 'a' });
    expect(r.ok && r.text).toContain('a1');
    expect(r.ok && r.text).not.toContain('b body');
    const b = pageMarkdown(md, { section: 'B' });
    expect(b.ok && b.text).toContain('b body');
  });

  it('refuses an unknown section or an offset outside the range', () => {
    expect(pageMarkdown('# A\nx', { section: 'zzz' }).ok).toBe(false);
    expect(pageMarkdown('# A\nx', { offset: 999 }).ok).toBe(false);
  });
});
