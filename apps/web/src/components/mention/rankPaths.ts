import { normalize, scoreToken } from '@/lib/palette';
import { baseName } from './mentionParse';

/** Ranking for `@` file suggestions: the file name counts most, then the whole path (so `models/snap` works). */

const PATH_WEIGHT = 0.6;

/** 0 = no match. A query with a `/` is matched against the path only. */
export function scorePath(query: string, path: string): number {
  const q = normalize(query);
  if (!q) return 1;
  const p = normalize(path);
  if (q.includes('/')) return scoreToken(q, p);
  return Math.max(scoreToken(q, normalize(baseName(path))), scoreToken(q, p) * PATH_WEIGHT);
}

/** Best first; ties go to the shorter path. `skip` leaves out paths shown in another section. */
export function rankPaths(
  paths: readonly string[],
  query: string,
  limit: number,
  skip?: ReadonlySet<string>,
): string[] {
  const scored: { p: string; s: number }[] = [];
  const first = normalize(query).replace(/\//g, '')[0];
  for (const p of paths) {
    if (skip?.has(p)) continue;
    // Cheap pre-filter for big trees: the first letter has to be there somewhere.
    if (first && !normalize(p).includes(first)) continue;
    const s = scorePath(query, p);
    if (s > 0) scored.push({ p, s });
  }
  scored.sort((a, b) => b.s - a.s || a.p.length - b.p.length || a.p.localeCompare(b.p));
  return scored.slice(0, limit).map((x) => x.p);
}

/** Indices of `text` to mark for `query`: the substring when there is one, else the letters in order. */
export function matchIndices(query: string, text: string): Set<number> {
  const q = normalize(query.slice(query.lastIndexOf('/') + 1));
  const t = normalize(text);
  const out = new Set<number>();
  if (!q) return out;
  const at = t.indexOf(q);
  if (at !== -1) {
    for (let i = 0; i < q.length; i++) out.add(at + i);
    return out;
  }
  let j = 0;
  for (let i = 0; i < t.length && j < q.length; i++) {
    if (t[i] === q[j]) {
      out.add(i);
      j++;
    }
  }
  return j === q.length ? out : new Set();
}
