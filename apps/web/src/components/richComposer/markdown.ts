import type { JSONContent } from '@tiptap/core';
import { splitMentions } from '@/components/mention/mentionParse';
import { codeRanges } from '@/cockpit/userMarkdownHtml';

export { minifyJsonBlocks, prettyJsonBlocks } from './jsonBlocks';

/**
 * The markdown the rich composer sends, and what it does to text coming in. What goes out is what an agent reads, so
 * it stays plain: text is never backslash-escaped, tables lose their padding, runs of blank lines collapse, and JSON
 * blocks can be minified. Code keeps every character.
 */

/** Outside code, the `|` table lines lose their cell padding (fewer tokens, same table). */
function compactTableLine(line: string): string {
  if (!/^\s*\|.*\|\s*$/.test(line)) return line;
  const cells = line
    .trim()
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map((c) => c.trim());
  if (cells.every((c) => /^:?-{3,}:?$/.test(c)))
    return `|${cells.map((c) => c.replace(/-{3,}/, '---')).join('|')}|`;
  return `| ${cells.join(' | ')} |`;
}

/** Applies `fn` to the parts of `md` outside fenced code. */
function outsideCode(md: string, fn: (part: string) => string): string {
  const fences = codeRanges(md).filter(([s]) => /^ {0,3}(`{3,}|~{3,})/.test(md.slice(s)));
  let out = '';
  let at = 0;
  for (const [s, e] of fences) {
    out += fn(md.slice(at, s)) + md.slice(s, e);
    at = e;
  }
  return out + fn(md.slice(at));
}

/**
 * A table pasted from a spreadsheet has no header row: the editor writes an empty one. Its first row becomes the
 * header instead.
 */
function promoteHeaders(lines: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const head = lines[i]!;
    const rule = lines[i + 1];
    const first = lines[i + 2];
    if (
      /^\|(\s*\|)+$/.test(head) &&
      rule !== undefined &&
      /^\|(:?-{3,}:?\|)+$/.test(rule) &&
      first !== undefined &&
      first.startsWith('|')
    ) {
      out.push(first, rule);
      i += 2;
      continue;
    }
    out.push(head);
  }
  return out;
}

/** The editor's markdown, tidied for sending and storing. */
export function tidyMarkdown(md: string): string {
  return outsideCode(md, (part) =>
    promoteHeaders(part.split('\n').map((l) => compactTableLine(l).replace(/ {2}$/, '')))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n'),
  ).trim();
}

const CODE_NODES = new Set(['codeBlock']);

/**
 * Mention tokens in the text nodes of `doc` (not in code) become mention chips: a draft, an edited message or a
 * suggested reply shows its `@files` as chips, as when they were picked.
 */
export function chipify(doc: JSONContent, marks?: ReadonlySet<string>): JSONContent {
  const walk = (node: JSONContent): JSONContent => {
    if (CODE_NODES.has(node.type ?? '') || !node.content) return node;
    const content: JSONContent[] = [];
    for (const child of node.content) {
      if (child.type !== 'text' || !child.text || child.marks?.some((m) => m.type === 'code')) {
        content.push(child.type === 'text' ? child : walk(child));
        continue;
      }
      for (const p of splitMentions(child.text, marks)) {
        if ('text' in p) content.push({ ...child, text: p.text });
        else content.push({ type: 'mention', attrs: { token: p.raw } });
      }
    }
    return { ...node, content };
  };
  return walk(doc);
}
