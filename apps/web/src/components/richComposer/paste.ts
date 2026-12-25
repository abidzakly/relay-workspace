/**
 * What a paste becomes in the rich composer. Rich HTML (a table from Excel or Word, formatted text) is left to the
 * editor, which keeps its tables and lists; plain text is looked at here: code copied from an IDE becomes a code block
 * in its language, JSON becomes a tidy ` ```json ` block, markdown becomes what it says. Pure, so it can be reasoned
 * about without an editor.
 */

export type PastePlan =
  | { kind: 'code'; language: string | null; text: string }
  | { kind: 'markdown'; text: string }
  | { kind: 'default' };

/** VS Code's `vscode-editor-data` mode ids → fence labels. */
const VSCODE_MODE: Record<string, string> = {
  typescriptreact: 'tsx',
  javascriptreact: 'jsx',
  shellscript: 'bash',
  plaintext: '',
};

/** The language VS Code put on the clipboard (`{"mode":"typescript"}`), or undefined when it is not VS Code. */
export function vscodeLanguage(data: string | null | undefined): string | null | undefined {
  if (!data) return undefined;
  try {
    const mode = (JSON.parse(data) as { mode?: unknown }).mode;
    if (typeof mode !== 'string') return null;
    const label = VSCODE_MODE[mode] ?? mode;
    return label || null;
  } catch {
    return undefined;
  }
}

/** JSON text, pretty-printed, or null (only objects and arrays: a lone number or word is just text). */
export function asJson(text: string): string | null {
  const t = text.trim();
  if (!/^[[{]/.test(t) || !/[\]}]$/.test(t)) return null;
  try {
    return JSON.stringify(JSON.parse(t), null, 2);
  } catch {
    return null;
  }
}

const MARKDOWN_HINT =
  /^(?: {0,3}(?:```|~~~)|#{1,6} \S|\s*\|.*\|\s*$|\s*(?:[-*+]|\d+[.)]) \S|> \S|\s*[-*_]{3,}\s*$)/m;
const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/m;

/** Markdown structure worth turning into blocks: a fence, a heading, a table, a list, a quote. */
export function looksLikeMarkdown(text: string): boolean {
  return (
    TABLE_RULE.test(text) ||
    /^ {0,3}(```|~~~)/m.test(text) ||
    (MARKDOWN_HINT.test(text) && text.includes('\n'))
  );
}

/**
 * Code without a fence: several lines, most of them shaped like code (indentation, braces, semicolons, `=>`, keywords
 * at the start). Prose with a stray brace does not qualify.
 */
export function looksLikeCode(text: string): boolean {
  const lines = text.split('\n').filter((l) => l.trim());
  if (lines.length < 3) return false;
  const codey = lines.filter(
    (l) =>
      /^(\t| {2,})\S/.test(l) ||
      /[;{}]\s*$/.test(l) ||
      /^\s*[)}\]]/.test(l) ||
      /=>|::|->|\(\)|^\s*(import|export|const|let|var|function|class|def|fun|val|return|if|for|while|public|private|package|#include|using|func|struct|SELECT|FROM|WHERE)\b/.test(
        l,
      ),
  ).length;
  const sentences = lines.filter(
    (l) => /[a-z]{3,}[,.]\s+[A-Za-z]/.test(l) && !/[;{}]/.test(l),
  ).length;
  return codey / lines.length >= 0.6 && sentences / lines.length < 0.3;
}

/** A best-effort fence label for unlabelled code. */
export function guessLanguage(text: string): string | null {
  if (asJson(text)) return 'json';
  if (
    /^\s*(import .* from |export (default )?(function|const|class)|const \w+ = \(|interface \w+ \{)/m.test(
      text,
    )
  )
    return /:\s*(string|number|boolean)\b|interface |<\w+>\(/.test(text) ? 'ts' : 'js';
  if (/^\s*(def |from \w+ import |import \w+$)/m.test(text)) return 'python';
  if (/^\s*(fun |val |package [\w.]+$)/m.test(text)) return 'kotlin';
  if (
    /^\s*(import 'package:|class \w+ extends (StatelessWidget|StatefulWidget)|Widget build\()/m.test(
      text,
    )
  )
    return 'dart';
  if (/^\s*(SELECT|INSERT|UPDATE|CREATE TABLE)\b/im.test(text)) return 'sql';
  if (/^\s*[$#] |^\s*(cd|ls|npm|pnpm|git|docker|curl) /m.test(text)) return 'bash';
  if (/^\s*<\/?[a-z][\w-]*[\s>]/m.test(text)) return 'html';
  return null;
}

/**
 * The plan for a paste. `html`: the clipboard's HTML, if any. `vscode`: its `vscode-editor-data`. `inCode`: the caret
 * is in a code block already, so the text goes in as is.
 */
export function planPaste(o: {
  text: string;
  html: string;
  vscode: string;
  inCode: boolean;
}): PastePlan {
  const { text, html, inCode } = o;
  if (inCode || !text.trim()) return { kind: 'default' };
  const vs = vscodeLanguage(o.vscode);
  if (vs !== undefined && text.includes('\n')) {
    if (vs === 'json' || asJson(text))
      return { kind: 'code', language: 'json', text: asJson(text) ?? text };
    if (vs === 'markdown') return { kind: 'markdown', text };
    return { kind: 'code', language: vs, text: text.replace(/\n$/, '') };
  }
  const json = asJson(text);
  if (json && json.includes('\n')) return { kind: 'code', language: 'json', text: json };
  // Cells copied from a spreadsheet with no HTML on the clipboard: tab-separated rows.
  const tsv = tsvAsMarkdown(text);
  if (tsv && !/<table\b/i.test(html)) return { kind: 'markdown', text: tsv };
  // Rich HTML with a table or formatting: the editor's own HTML parsing keeps it.
  if (
    html &&
    /<(table|ul|ol|h[1-6]|pre|blockquote|strong|b|em|i)\b/i.test(html) &&
    !/<pre\b/i.test(html)
  )
    return { kind: 'default' };
  // An IDE that puts monospace HTML (JetBrains, Xcode) or plain code-looking text.
  if ((html && /<pre\b|font-family:[^;"]*mono/i.test(html)) || looksLikeCode(text)) {
    if (looksLikeMarkdown(text) && /^ {0,3}(```|~~~)/m.test(text))
      return { kind: 'markdown', text };
    return { kind: 'code', language: guessLanguage(text), text: text.replace(/\n$/, '') };
  }
  if (looksLikeMarkdown(text)) return { kind: 'markdown', text };
  return { kind: 'default' };
}

/** Rows of the GFM tables in `md` (header and body), for the "send as .csv" offer. */
export function tableRows(md: string): number {
  return md.split('\n').filter((l) => /^\s*\|.*\|\s*$/.test(l) && !TABLE_RULE.test(l)).length;
}

/** The first GFM table in `md` as CSV, or null. */
export function tableAsCsv(md: string): string | null {
  const lines = md.split('\n').filter((l) => /^\s*\|.*\|\s*$/.test(l));
  if (lines.length < 2) return null;
  const cell = (c: string) => {
    const v = c.trim().replace(/\\\|/g, '|');
    return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  return lines
    .filter((l) => !TABLE_RULE.test(l))
    .map((l) =>
      l
        .trim()
        .slice(1, -1)
        .split(/(?<!\\)\|/)
        .map(cell)
        .join(','),
    )
    .join('\n');
}

/** Tab-separated rows (every line the same number of cells, at least 2×2) as a GFM table, or null. */
export function tsvAsMarkdown(text: string): string | null {
  const lines = text.replace(/\r/g, '').replace(/\n+$/, '').split('\n');
  if (lines.length < 2) return null;
  const rows = lines.map((l) => l.split('\t'));
  const n = rows[0]!.length;
  if (n < 2 || rows.some((r) => r.length !== n)) return null;
  const esc = (c: string) => c.trim().replace(/\|/g, '\\|') || ' ';
  const line = (r: string[]) => `| ${r.map(esc).join(' | ')} |`;
  return [line(rows[0]!), `|${Array(n).fill('---').join('|')}|`, ...rows.slice(1).map(line)].join(
    '\n',
  );
}

/** A paste big enough to offer as a .csv: a table of 80+ rows, or one over 10k characters. Its rows, else 0. */
export function bigTableRows(md: string): number {
  const rows = tableRows(md);
  if (rows === 0 || !md.trim().startsWith('|')) return 0;
  return rows >= 80 || md.length >= 10_000 ? rows : 0;
}
