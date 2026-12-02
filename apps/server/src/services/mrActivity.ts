import type {
  ActivityEvent,
  ActivityKind,
  Note,
  ThreadLineChange,
  VersionRef,
} from '@relay/shared';

/**
 * GitLab system notes → MR activity and "changed this line" marks. GitLab writes these notes in English with a fixed
 * wording (`added 1 commit`, `approved this merge request`, …); anything unrecognised becomes `other` and keeps its
 * raw text. UNVERIFIED against every GitLab version: the patterns follow GitLab 15–17.
 */

const SHA = '[0-9a-f]{7,64}';

/** `…/diffs?diff_id=123&start_sha=abc…` in a system note link → the version pair to compare. */
export function versionRefFrom(body: string): VersionRef | null {
  const diff = /[?&]diff_id=(\d{1,12})/.exec(body);
  const start = new RegExp(`[?&]start_sha=(${SHA})`, 'i').exec(body);
  if (!diff || !start) return null;
  return { diffId: Number(diff[1]), startSha: start[1]!.toLowerCase() };
}

/** "changed this line in [version 2 of the diff](…)". */
export function isLineChange(body: string): boolean {
  return /^changed this line in /i.test(body.trim());
}

export function lineChangeFrom(n: Note): ThreadLineChange {
  const v = /version (\d{1,5}) of the diff/i.exec(n.body);
  return {
    noteId: n.noteId,
    author: n.author,
    ...(n.authorName !== undefined ? { authorName: n.authorName } : {}),
    at: n.createdAt,
    version: v ? Number(v[1]) : null,
    compare: versionRefFrom(n.body),
  };
}

const RULES: readonly (readonly [ActivityKind, RegExp])[] = [
  ['commits_added', /^added \d+ (?:new )?commits?\b/i],
  ['unapproved', /^unapproved this merge request/i],
  ['approved', /^approved this merge request/i],
  ['merged', /^merged\b/i],
  ['reopened', /^reopened\b/i],
  ['closed', /^closed\b/i],
  ['draft', /^marked this merge request as \*{0,2}(?:draft|work in progress)/i],
  ['ready', /^marked this merge request as \*{0,2}ready/i],
  ['review_requested', /^requested review from /i],
  ['assigned', /^(?:assigned to|unassigned) /i],
  ['title_changed', /^changed title /i],
  ['description_changed', /^changed the description/i],
  ['resolved_all', /^resolved all (?:threads|discussions)/i],
  ['target_changed', /^changed target branch /i],
  ['mentioned', /^mentioned in /i],
];

/** `<li>704c1311 - refactor: …</li>` items of an "added N commits" note. */
function commitsFrom(body: string): { shortId: string; title: string }[] {
  const out: { shortId: string; title: string }[] = [];
  const re = new RegExp(`<li>\\s*(${SHA}(?:\\.\\.\\.${SHA})?)\\s+-\\s+([\\s\\S]*?)</li>`, 'gi');
  for (const m of body.matchAll(re)) {
    out.push({
      shortId: m[1]!.slice(0, 40),
      title: m[2]!
        .replace(/<[^>]*>/g, '')
        .trim()
        .slice(0, 300),
    });
    if (out.length >= 50) break;
  }
  return out;
}

export function activityFrom(n: Note, avatar?: string | null): ActivityEvent {
  const body = n.body.trim();
  const kind = RULES.find(([, re]) => re.test(body))?.[0] ?? 'other';
  const base: ActivityEvent = {
    id: n.noteId,
    kind,
    at: n.createdAt,
    author: n.author,
    ...(n.authorName !== undefined ? { authorName: n.authorName } : {}),
    ...(avatar !== undefined ? { avatar } : {}),
    text: body.slice(0, 4000),
  };
  if (kind !== 'commits_added') return base;
  const count = Number(/^added (\d+)/i.exec(body)?.[1] ?? 0);
  return { ...base, count, commits: commitsFrom(body), compare: versionRefFrom(body) };
}
