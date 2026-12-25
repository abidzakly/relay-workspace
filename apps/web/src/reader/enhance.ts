/**
 * What the Reader recognises inside a document, and the plain helpers its quiet actions use (reader/ReaderActions.tsx).
 * Nothing here changes what the page looks like at rest: elements are classified when the pointer reaches them.
 */

/** `GET /api/x` at the start of a heading or an inline code span. */
const ENDPOINT = /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/[^\s`'")]*)/;

export interface Endpoint {
  method: string;
  path: string;
}

export function endpointIn(text: string): Endpoint | null {
  const m = ENDPOINT.exec(text);
  return m ? { method: m[1]!, path: m[2]! } : null;
}

export const curlFor = ({ method, path }: Endpoint) =>
  method === 'GET' ? `curl "$BASE_URL${path}"` : `curl -X ${method} "$BASE_URL${path}"`;

export interface FilePath {
  path: string;
  line?: number;
  /** Starts at `/`, so an editor can open it as is. */
  absolute: boolean;
}

/** `~/Work/x`, `/etc/hosts`, `./src/a.ts`, `src/a.ts:12`. Not URLs, not branch names without a file extension. */
export function filePathIn(text: string): FilePath | null {
  const t = text.trim();
  if (!t || /\s/.test(t) || /^[a-z]+:\/\//i.test(t)) return null;
  const m = /^(.+?)(?::(\d+))?$/.exec(t);
  const path = m?.[1] ?? t;
  const line = m?.[2] ? Number(m[2]) : undefined;
  const rooted = /^(~\/|\/|\.\.?\/)/.test(path);
  const hasFile = /\/[^/]+\.[A-Za-z0-9]{1,8}$/.test(path) || /^[^/]+\.[A-Za-z0-9]{1,8}$/.test(path);
  if (!rooted && !(hasFile && path.includes('/'))) return null;
  if (path.startsWith('/api/')) return null;
  return { path, line, absolute: path.startsWith('/') };
}

export const editorUrl = ({ path, line }: FilePath) =>
  `vscode://file${encodeURI(path)}${line ? `:${line}` : ''}`;

/** A table's cells as text, header row first. */
function cellsOf(table: HTMLTableElement): string[][] {
  return [...table.rows].map((r) =>
    [...r.cells].map((c) => (c.textContent ?? '').replace(/\s+/g, ' ').trim()),
  );
}

export function tableAsTsv(table: HTMLTableElement): string {
  return cellsOf(table)
    .map((r) => r.join('\t'))
    .join('\n');
}

export function tableAsMarkdown(table: HTMLTableElement): string {
  const rows = cellsOf(table).map((r) => r.map((c) => c.replace(/\|/g, '\\|')));
  if (!rows.length) return '';
  const width = Math.max(...rows.map((r) => r.length));
  const line = (r: string[]) =>
    `| ${Array.from({ length: width }, (_, i) => r[i] ?? '').join(' | ')} |`;
  const [head, ...body] = rows;
  return [line(head!), line(Array(width).fill('---')), ...body.map(line)].join('\n');
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * Sorts a table's body by one column, cycling ascending, descending, then the original order. Only the page changes;
 * the document is never rewritten.
 */
export function sortTable(th: HTMLTableCellElement) {
  const table = th.closest('table');
  const body = table?.tBodies[0];
  if (!table || !body) return;
  const col = th.cellIndex;
  const rows = [...body.rows];
  rows.forEach((r, i) => (r.dataset.raI ??= String(i)));
  const next =
    th.getAttribute('aria-sort') === 'ascending'
      ? 'descending'
      : th.getAttribute('aria-sort') === 'descending'
        ? 'none'
        : 'ascending';
  for (const h of table.querySelectorAll('th')) h.removeAttribute('aria-sort');
  if (next !== 'none') th.setAttribute('aria-sort', next);
  const text = (r: HTMLTableRowElement) => (r.cells[col]?.textContent ?? '').trim();
  rows.sort((a, b) =>
    next === 'none'
      ? Number(a.dataset.raI) - Number(b.dataset.raI)
      : collator.compare(text(a), text(b)) * (next === 'ascending' ? 1 : -1),
  );
  body.append(...rows);
}

/** A task line in Markdown source: `- [ ] x`, `1. [x] y`. */
const TASK = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;

/**
 * The body with its `index`-th task item (in document order, code fences skipped) set to `checked`, or null when the
 * source no longer has that many tasks (it changed under us).
 */
export function setTaskInSource(body: string, index: number, checked: boolean): string | null {
  const lines = body.split('\n');
  let fence: string | null = null;
  let n = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const f = FENCE.exec(line);
    if (f) {
      const mark = f[1]!;
      if (fence === null) fence = mark[0]!;
      else if (mark[0] === fence) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const m = TASK.exec(line);
    if (!m) continue;
    if (n++ === index) {
      lines[i] = line.replace(TASK, `$1${checked ? 'x' : ' '}$3`);
      return lines.join('\n');
    }
  }
  return null;
}

/** Turns the sanitizer's inert task checkboxes into working ones, numbered in document order. */
export function enableTasks(root: HTMLElement) {
  root.querySelectorAll<HTMLInputElement>('li > input[type="checkbox"]').forEach((box, i) => {
    box.disabled = false;
    box.dataset.task = String(i);
    box.closest('li')?.classList.add('reader-task');
  });
}

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
