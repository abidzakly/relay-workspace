import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import { escapeMd } from './markdownText';
import { openPdf } from './pdfjs';

interface Line {
  text: string;
  size: number;
  /** Baseline, in page units from the bottom. */
  y: number;
  /** Left and right ends, in page units. */
  x0: number;
  x1: number;
  page: number;
}

const BULLET = /^[•●▪◦‣∙·○■□–—-]\s*/;

/**
 * A PDF's text as Markdown. A PDF keeps no structure, only placed glyphs, so it is rebuilt from the layout: runs on one
 * baseline make a line, a wide gap between lines ends a paragraph, and lines set clearly larger than the body text
 * become headings (the largest size `##`, then `###`, then `####`). Without any such headings, each page starts with
 * one (`pageHeading`), so the contents and j / k still have something to move between.
 */
export async function pdfToMarkdown(
  data: ArrayBuffer,
  pageHeading: (n: number) => string,
  onPage?: (done: number, total: number) => void,
) {
  const pdf = await openPdf(data);
  const lines: Line[] = [];
  try {
    for (let p = 1; p <= pdf.numPages; p++) {
      onPage?.(p - 1, pdf.numPages);
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      let cur: Line | null = null;
      for (const raw of content.items) {
        if (!('str' in raw)) continue;
        const item = raw as TextItem;
        const size = Math.round(Math.hypot(item.transform[2]!, item.transform[3]!) * 10) / 10;
        const y = item.transform[5]!;
        const x = item.transform[4]!;
        if (cur && Math.abs(cur.y - y) > Math.max(cur.size, size) * 0.5) {
          lines.push(cur);
          cur = null;
        }
        if (item.str) {
          if (!cur) cur = { text: item.str, size, y, x0: x, x1: x + item.width, page: p };
          else {
            // Runs that touch are one word (a ligature like "fi" is often its own run); a gap is a space.
            const apart = x - cur.x1 > size * 0.15;
            const glue = apart && !cur.text.endsWith(' ') && !item.str.startsWith(' ') ? ' ' : '';
            cur.text += glue + item.str;
            cur.size = Math.max(cur.size, size);
            cur.x0 = Math.min(cur.x0, x);
            cur.x1 = Math.max(cur.x1, x + item.width);
          }
        }
        if (item.hasEOL && cur) {
          lines.push(cur);
          cur = null;
        }
      }
      if (cur) lines.push(cur);
      page.cleanup();
    }
  } finally {
    void pdf.loadingTask.destroy();
  }

  const clean = lines
    .map((l) => ({ ...l, text: l.text.replace(/\s+/g, ' ').trim() }))
    .filter((l) => l.text);
  if (clean.length === 0) return '';

  // The body size: the one most characters are set in.
  const weight = new Map<number, number>();
  for (const l of clean) weight.set(l.size, (weight.get(l.size) ?? 0) + l.text.length);
  const body = [...weight.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  const isHeading = (l: Line) => l.size >= body * 1.25 && l.text.length <= 140;
  const headingSizes = [...new Set(clean.filter(isHeading).map((l) => l.size))].sort(
    (a, b) => b - a,
  );
  const marks = (size: number) => '#'.repeat(Math.min(4, 2 + headingSizes.indexOf(size)));

  const out: string[] = [];
  let para = '';
  const flush = () => {
    if (para) out.push(para, '');
    para = '';
  };
  // The text measure per page: a line that ends well short of it ends its paragraph (or is a list item, a table row).
  const measure = new Map<number, number>();
  for (const l of clean) measure.set(l.page, Math.max(measure.get(l.page) ?? 0, l.x1 - l.x0));
  const short = (l: Line) => l.x1 - l.x0 < (measure.get(l.page) ?? 0) * 0.75;
  let prev: Line | null = null;
  for (const l of clean) {
    if (l.page !== prev?.page) {
      flush();
      if (headingSizes.length === 0) out.push(`## ${pageHeading(l.page)}`, '');
    }
    if (isHeading(l)) {
      flush();
      // A heading set on two lines stays one heading.
      const last = out.at(-2);
      if (
        prev &&
        prev.page === l.page &&
        isHeading(prev) &&
        prev.size === l.size &&
        last?.startsWith('#')
      )
        out[out.length - 2] = `${last} ${escapeMd(l.text)}`;
      else out.push(`${marks(l.size)} ${escapeMd(l.text)}`, '');
      prev = l;
      continue;
    }
    const bullet = BULLET.test(l.text);
    const numbered = /^\d{1,3}[.)]\s/.test(l.text);
    const gap = prev && prev.page === l.page ? prev.y - l.y : 0;
    if (
      bullet ||
      numbered ||
      gap > Math.max(prev?.size ?? body, l.size) * 1.8 ||
      (prev && (isHeading(prev) || short(prev)))
    )
      flush();
    const text = bullet ? `- ${escapeMd(l.text.replace(BULLET, ''))}` : escapeMd(l.text);
    if (!para) para = numbered ? l.text.replace(/^(\d{1,3})[.)]\s/, '$1. ') : text;
    // A word broken over two lines with a hyphen is joined again.
    else if (/[a-z]-$/.test(para) && /^[a-z]/.test(l.text)) para = para.slice(0, -1) + text;
    else para += ` ${text}`;
    prev = l;
  }
  flush();
  return out.join('\n').trim() + '\n';
}
