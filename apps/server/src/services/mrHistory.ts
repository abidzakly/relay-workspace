import type { CommitSummary, DiffFile, MrDiffSlice, MrHistory, MrVersion } from '@relay/shared';

/** The GET-only slice of `GitlabService` the history views need. */
export interface MrHistoryReader {
  getMrCommits(iid: number): Promise<{ commits: CommitSummary[]; truncated: boolean }>;
  getMrVersions(iid: number): Promise<MrVersion[]>;
  getCommitDiff(sha: string): Promise<{ files: DiffFile[]; truncated: boolean }>;
  compare(
    from: string,
    to: string,
    opts?: { straight?: boolean },
  ): Promise<{ files: DiffFile[]; truncated: boolean }>;
}

/** History moves with each push: a short TTL. Diffs of a SHA (or a SHA pair) never change: a longer one. */
const HISTORY_TTL_MS = 30_000;
const DIFF_TTL_MS = 10 * 60_000;
const MAX_ENTRIES = 200;

const historyCache = new Map<string, { at: number; value: MrHistory }>();
const diffCache = new Map<string, { at: number; value: MrDiffSlice }>();

function put<T>(
  m: Map<string, { at: number; value: T }>,
  key: string,
  value: T,
  now: number,
): void {
  m.delete(key);
  m.set(key, { at: now, value });
  while (m.size > MAX_ENTRIES) m.delete(m.keys().next().value!);
}

function hit<T>(m: Map<string, { at: number; value: T }>, key: string, ttl: number, now: number) {
  const e = m.get(key);
  return e && now - e.at < ttl ? e.value : undefined;
}

/** Commits (newest first) + diff versions (oldest first). A failed versions read leaves `versions` empty. */
export async function readMrHistory(
  r: MrHistoryReader,
  repoId: string,
  iid: number,
  now: number,
  opts: { fresh?: boolean } = {},
): Promise<MrHistory> {
  const key = `${repoId}#${iid}`;
  const cached = opts.fresh ? undefined : hit(historyCache, key, HISTORY_TTL_MS, now);
  if (cached) return cached;
  const [commits, versions] = await Promise.all([
    r.getMrCommits(iid),
    r.getMrVersions(iid).catch(() => [] as MrVersion[]),
  ]);
  const value: MrHistory = { commits: commits.commits, truncated: commits.truncated, versions };
  put(historyCache, key, value, now);
  return value;
}

export class HistoryRefError extends Error {}

/** The diff one commit of THIS MR introduced. A SHA outside the MR is refused (no reads of arbitrary commits). */
export async function readCommitDiff(
  r: MrHistoryReader,
  repoId: string,
  iid: number,
  sha: string,
  now: number,
): Promise<MrDiffSlice> {
  const want = sha.toLowerCase();
  const find = (h: MrHistory) =>
    h.commits.find((c) => c.id.toLowerCase() === want || c.id.toLowerCase().startsWith(want));
  let commit = find(await readMrHistory(r, repoId, iid, now));
  // A push since the last read: look once more before refusing.
  commit ??= find(await readMrHistory(r, repoId, iid, now, { fresh: true }));
  if (!commit) throw new HistoryRefError('This commit is not part of the merge request');
  const full = commit.id.toLowerCase();
  const key = `${repoId}@${full}`;
  const cached = hit(diffCache, key, DIFF_TTL_MS, now);
  if (cached) return cached;
  const value = await r.getCommitDiff(full);
  put(diffCache, key, value, now);
  return value;
}

/**
 * Changes between two diff versions of THIS MR: `diffId` names the newer version, `startSha` the older head (GitLab's
 * "Compare with previous version" / "Compare changes" links). Both must belong to the MR's versions.
 */
export async function readVersionCompare(
  r: MrHistoryReader,
  repoId: string,
  iid: number,
  q: { diffId: number; startSha: string; path?: string },
  now: number,
): Promise<MrDiffSlice> {
  const start = q.startSha.toLowerCase();
  const pick = (vs: MrVersion[]) => {
    const to = vs.find((v) => v.id === q.diffId);
    const from = vs
      .flatMap((v) => [v.headSha, v.baseSha, v.startSha])
      .find((sha): sha is string => !!sha && (sha === start || sha.startsWith(start)));
    return to && from ? { to, from } : null;
  };
  // A push since the last read: look once more before refusing.
  const pair =
    pick((await readMrHistory(r, repoId, iid, now)).versions) ??
    pick((await readMrHistory(r, repoId, iid, now, { fresh: true })).versions);
  if (!pair) throw new HistoryRefError('This version is not part of the merge request');
  const { from, to } = pair;
  const key = `${repoId}@${from}..${to.headSha}`;
  let slice = hit(diffCache, key, DIFF_TTL_MS, now);
  if (!slice) {
    if (from === to.headSha) slice = { files: [], truncated: false };
    else {
      const c = await r.compare(from, to.headSha, { straight: true });
      slice = { files: c.files, truncated: c.truncated };
    }
    put(diffCache, key, slice, now);
  }
  if (!q.path) return slice;
  const path = q.path;
  return {
    files: slice.files.filter((f) => f.path === path || f.oldPath === path),
    truncated: slice.truncated,
  };
}
