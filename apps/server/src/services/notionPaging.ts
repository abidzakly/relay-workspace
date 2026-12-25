/**
 * A long Notion page handed to an agent one part at a time: a table of contents with the char offset of each heading,
 * then one part cut on a line boundary, then where the next part starts. Short pages come back whole.
 */

export const PAGE_PART_CHARS = 20_000;

export interface MarkdownHeading {
  level: number;
  text: string;
  offset: number;
}

/** `#` to `###` headings outside code fences, with the char offset where each line starts. */
export function markdownHeadings(md: string): MarkdownHeading[] {
  const out: MarkdownHeading[] = [];
  let fenced = false;
  let at = 0;
  for (const line of md.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    else if (!fenced) {
      const m = /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
      if (m) out.push({ level: m[1]!.length, text: m[2]!, offset: at });
    }
    at += line.length + 1;
  }
  return out;
}

function findSection(heads: readonly MarkdownHeading[], query: string): number {
  const q = query.trim().toLowerCase();
  const plain = (t: string) => t.replace(/[*_`]/g, '').trim().toLowerCase();
  const exact = heads.findIndex((h) => plain(h.text) === q);
  return exact >= 0 ? exact : heads.findIndex((h) => plain(h.text).includes(q));
}

export type PagedMarkdown = { ok: true; text: string } | { ok: false; error: string };

/**
 * `section` limits the range to a heading and what sits under it (up to the next heading of the same or a higher
 * level); `offset` (an absolute char offset, as the contents and the "next" line give it) picks the part.
 */
export function pageMarkdown(
  md: string,
  opts: { section?: string; offset?: number; size?: number } = {},
): PagedMarkdown {
  const size = Math.max(1000, opts.size ?? PAGE_PART_CHARS);
  const whole = opts.section === undefined && opts.offset === undefined;
  if (whole && md.length <= size) return { ok: true, text: md };

  const heads = markdownHeadings(md);
  let from = 0;
  let to = md.length;
  let scope = 'the page';
  if (opts.section !== undefined && opts.section.trim()) {
    const i = findSection(heads, opts.section);
    if (i < 0) {
      return {
        ok: false,
        error: `No heading matches "${opts.section}". Headings: ${heads.map((h) => h.text).join(' | ') || '(none)'}.`,
      };
    }
    const h = heads[i]!;
    from = h.offset;
    const next = heads.slice(i + 1).find((n) => n.level <= h.level);
    to = next ? next.offset : md.length;
    scope = `section "${h.text}"`;
  }
  const start = opts.offset === undefined ? from : Math.trunc(opts.offset);
  if (start < from || start >= to) {
    return {
      ok: false,
      error: `offset ${opts.offset} is outside ${scope} (chars ${from}–${to}).`,
    };
  }
  let end = Math.min(to, start + size);
  if (end < to) {
    const nl = md.lastIndexOf('\n', end - 1);
    if (nl > start) end = nl + 1;
  }

  const toc = heads.map((h) => `${'  '.repeat(h.level - 1)}- [offset ${h.offset}] ${h.text}`);
  const lines = [
    `Long page: ${md.length} chars, handed over in parts. Contents (pass section or offset to jump):`,
    ...(toc.length ? toc : ['- (no headings)']),
    '',
    `Part of ${scope}: chars ${start}–${end} of ${md.length}.`,
    '---',
    md.slice(start, end).replace(/\n$/, ''),
    '---',
    end < to
      ? `More: call get_page again with the same page${opts.section ? ' and section' : ''} and offset=${end}.`
      : `End of ${scope}.`,
  ];
  return { ok: true, text: `${lines.join('\n')}\n` };
}
