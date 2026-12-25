import { createContext, useContext } from 'react';
import type { Segment } from '../intraline';

/**
 * Clickable names in the code viewer: a type-like identifier (`LogViewTable`) goes to its declaration, an import
 * string (`'package:app/models/x.dart'`, `'./x'`) opens that file. Marked per line from its text, then cut into the
 * highlighted segments so a click anywhere on the name works.
 */

/** On inside the code viewer only: every other diff stays plain text. */
export const SymbolLinks = createContext(false);
export const useSymbolLinks = () => useContext(SymbolLinks);

export interface Link {
  start: number;
  end: number;
  sym?: string;
  imp?: string;
}

const IMPORT_LINE =
  /^\s*(?:import|export|part|from)\b[^'"]*?(['"])([^'"]+)\1|^\s*(?:import|export)\b.*?\bfrom\s*(['"])([^'"]+)\3|\brequire\(\s*(['"])([^'"]+)\5\s*\)/;
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*|#(?!include)|--)/;
/** PascalCase, at least two characters, at least one lower-case letter (so `A`, `ID`, `HTTP` stay plain). */
const TYPE_NAME = /\b[A-Z][A-Za-z0-9_]*[a-z][A-Za-z0-9_]*\b/g;

export function linksOf(text: string): Link[] {
  const out: Link[] = [];
  const imp = IMPORT_LINE.exec(text);
  if (imp) {
    const spec = imp[2] ?? imp[4] ?? imp[6];
    if (spec && !spec.startsWith('dart:')) {
      const start = text.indexOf(spec, imp.index);
      out.push({ start, end: start + spec.length, imp: spec });
    }
  }
  if (COMMENT_LINE.test(text)) return out;
  const quoted = quotedRanges(text);
  for (const m of text.matchAll(TYPE_NAME)) {
    const start = m.index;
    const end = start + m[0].length;
    if (out.some((l) => start < l.end && end > l.start)) continue;
    // A word in a string or a trailing comment is text, not a type.
    if (quoted.some(([a, b]) => start >= a && end <= b)) continue;
    out.push({ start, end, sym: m[0] });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Spans of `'…'`, `"…"`, `` `…` `` literals and a trailing `//` comment on one line. */
function quotedRanges(text: string): [number, number][] {
  const out: [number, number][] = [];
  let quote: string | null = null;
  let from = 0;
  for (let k = 0; k < text.length; k++) {
    const c = text[k]!;
    if (quote) {
      if (c === '\\') k++;
      else if (c === quote) {
        out.push([from, k + 1]);
        quote = null;
      }
    } else if (c === "'" || c === '"' || c === '`') {
      quote = c;
      from = k;
    } else if (c === '/' && text[k + 1] === '/') {
      out.push([k, text.length]);
      break;
    }
  }
  if (quote) out.push([from, text.length]);
  return out;
}

export interface LinkedSegment extends Segment {
  sym?: string;
  imp?: string;
}

/** Cuts the line's segments at the link edges and tags the pieces inside a link. */
export function linkSegments(segs: readonly Segment[], links: readonly Link[]): LinkedSegment[] {
  if (links.length === 0) return segs as LinkedSegment[];
  const cuts = new Set<number>();
  for (const l of links) cuts.add(l.start).add(l.end);
  const out: LinkedSegment[] = [];
  let at = 0;
  for (const s of segs) {
    const end = at + s.content.length;
    let from = at;
    const points = [...cuts].filter((c) => c > at && c < end).sort((a, b) => a - b);
    for (const to of [...points, end]) {
      const piece = s.content.slice(from - at, to - at);
      const link = links.find((l) => from >= l.start && to <= l.end);
      out.push({
        ...s,
        content: piece,
        ...(link?.sym ? { sym: link.sym } : {}),
        ...(link?.imp ? { imp: link.imp } : {}),
      });
      from = to;
    }
    at = end;
  }
  return out;
}
