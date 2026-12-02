import { z } from 'zod';
import type { CommitSummary, MrVersion } from '@relay/shared';
import { mapCommit } from './gitlabReview';

/**
 * Pure mapping for the MR history reads (commits, diff versions). Shapes follow GitLab's documented REST v4 API
 * (`/merge_requests/:iid/commits`, `/merge_requests/:iid/versions`). UNVERIFIED against the live instance.
 */

const SHA_RE = /^[0-9a-f]{7,64}$/i;

const toMs = (s: string | null | undefined): number | null => {
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
};

/** `/merge_requests/:iid/commits` (newest first). Malformed items are skipped. `undefined` = not an array. */
export function mapMrCommits(raw: unknown): CommitSummary[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: CommitSummary[] = [];
  for (const item of raw) {
    const c = mapCommit(item);
    if (c && SHA_RE.test(c.id)) out.push(c);
  }
  return out;
}

const RawVersionSchema = z.looseObject({
  id: z.number().int().positive(),
  head_commit_sha: z.string().regex(SHA_RE),
  base_commit_sha: z.string().regex(SHA_RE).nullish(),
  start_commit_sha: z.string().regex(SHA_RE).nullish(),
  created_at: z.string().nullish(),
});

/**
 * `/merge_requests/:iid/versions` (GitLab returns newest first). Returned OLDEST first, numbered from 1 the way
 * GitLab's "version N of the diff" counts them. `undefined` = not an array.
 */
export function mapMrVersions(raw: unknown): MrVersion[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const rows: Omit<MrVersion, 'number'>[] = [];
  for (const item of raw) {
    const p = RawVersionSchema.safeParse(item);
    if (!p.success) continue;
    rows.push({
      id: p.data.id,
      headSha: p.data.head_commit_sha.toLowerCase(),
      baseSha: p.data.base_commit_sha?.toLowerCase() ?? null,
      startSha: p.data.start_commit_sha?.toLowerCase() ?? null,
      createdAt: toMs(p.data.created_at),
    });
  }
  rows.sort((a, b) => a.id - b.id);
  return rows.map((v, i) => ({ ...v, number: i + 1 }));
}
