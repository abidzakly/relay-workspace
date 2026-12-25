import { and, eq, inArray } from 'drizzle-orm';
import {
  ancestorsOf,
  buildStackForest,
  stacksOf,
  type MergeGateInput,
  type MrStack,
  type MrStackRef,
  type StackInputNode,
} from '@relay/shared';
import type { MrVersion } from '@relay/shared';
import type { AppDb } from '../db';
import { mrCommits, mrs } from '../db/schema';
import type { MrFields } from './gitlabMr';
import { GitlabApiError } from './gitlabService';

/**
 * Stacked MRs. Two halves:
 *  - LIVE (`readLiveStack`): what the merge gate decides on. Every read failure, truncated list or missing SHA
 *    FAILS CLOSED (`status: 'error'`). Nothing cached is trusted here.
 *  - CACHE (`loadStackRefs`): the cosmetic layout of the lists (parent at the bottom, `#n` badges).
 */

/** The GET-only slice of `GitlabService` the live check needs. */
export interface StackReader {
  getMrCommitShas(iid: number): Promise<{ shas: string[]; truncated: boolean }>;
  listOpenMrsInto(targetBranch: string): Promise<{ mrs: MrFields[]; complete: boolean }>;
  /** Diff versions (one per push). Without it only current heads link a stack (a moved parent goes unseen). */
  getMrVersions?(iid: number): Promise<MrVersion[]>;
  /** `from..to` (straight): whether a head holds a commit. Needed to clear a restack marker once its parent merged. */
  compare?(
    from: string,
    to: string,
    opts?: { straight?: boolean },
  ): Promise<{ commits: readonly unknown[] }>;
}

/**
 * The MR was built on an OLD head of its stack parent. Kept (in `mr_commits.stale_parent`) after the parent merges:
 * then the parent's commits are in the target branch and the MR's own commit list no longer shows the link.
 */
export interface StaleParent {
  parentIid: number;
  parentBranch: string;
  /** The parent's head the MR was built on. */
  oldBase: string;
  /** The parent's latest head seen while it was open (its final head once merged). */
  parentHead: string;
  targetBranch: string;
}

const sameMarker = (a: StaleParent | null | undefined, b: StaleParent | null): boolean =>
  (a ?? null) === b ||
  (!!a &&
    !!b &&
    a.parentIid === b.parentIid &&
    a.parentBranch === b.parentBranch &&
    a.oldBase.toLowerCase() === b.oldBase.toLowerCase() &&
    a.parentHead.toLowerCase() === b.parentHead.toLowerCase() &&
    a.targetBranch === b.targetBranch);

function writeMarker(store: AppDb, repoId: string, iid: number, marker: StaleParent | null): void {
  store.db
    .update(mrCommits)
    .set({ staleParent: marker })
    .where(and(eq(mrCommits.repoId, repoId), eq(mrCommits.iid, iid)))
    .run();
}

/** True when `head` holds `sha` (nothing of `head..sha` is missing). Throws when the read fails. */
async function holds(
  reader: Pick<StackReader, 'compare'>,
  head: string,
  sha: string,
): Promise<boolean> {
  if (!reader.compare) throw new Error('compare is not available');
  const r = await reader.compare(head, sha, { straight: true });
  return r.commits.length === 0;
}

/** Earlier heads of an MR from its diff versions, the current head left out. */
export const pastHeadsOf = (versions: readonly MrVersion[], head: string | null): string[] => {
  const cur = head?.toLowerCase() ?? null;
  return [...new Set(versions.map((v) => v.headSha.toLowerCase()).filter((h) => h !== cur))];
};

/**
 * Past heads of each open MR, for the live gate. The cache is trusted only when its head equals GitLab's live head
 * (its past heads were read at that head, and a push always moves the head). Otherwise the versions are read live.
 * Throws when a live read fails: the caller fails closed.
 */
async function livePastHeads(
  reader: StackReader,
  mrs: readonly { iid: number; headSha: string | null }[],
  store: AppDb | undefined,
  repoId: string | undefined,
): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>();
  if (!reader.getMrVersions) return out;
  const cached = new Map<number, { headSha: string; pastHeads: string[] | null }>();
  if (store && repoId && mrs.length) {
    const rows = store.db
      .select({ iid: mrCommits.iid, headSha: mrCommits.headSha, pastHeads: mrCommits.pastHeads })
      .from(mrCommits)
      .where(
        and(
          eq(mrCommits.repoId, repoId),
          inArray(
            mrCommits.iid,
            mrs.map((m) => m.iid),
          ),
        ),
      )
      .all();
    for (const r of rows) cached.set(r.iid, r);
  }
  await Promise.all(
    mrs.map(async (m) => {
      const c = cached.get(m.iid);
      if (c && c.pastHeads && m.headSha && c.headSha.toLowerCase() === m.headSha.toLowerCase()) {
        out.set(m.iid, c.pastHeads);
        return;
      }
      out.set(m.iid, pastHeadsOf(await reader.getMrVersions!(m.iid), m.headSha));
    }),
  );
  return out;
}

/** Pushed branches without an MR (`branch_pushes`); their heads count as ancestors too. */
export type BranchHeadsReader = () => Promise<readonly { branch: string; sha: string }[]>;

const safeMsg = (e: unknown): string =>
  e instanceof GitlabApiError ? e.message : 'unexpected error';

export async function readLiveStack(
  reader: StackReader,
  mr: { iid: number; sourceBranch: string; targetBranch: string; headSha?: string | null },
  opts: { branchHeads?: BranchHeadsReader; store?: AppDb; repoId?: string; now?: number } = {},
): Promise<MergeGateInput['stack']> {
  const fail = (message: string): MergeGateInput['stack'] => ({
    status: 'error',
    openParents: [],
    commitCount: null,
    message,
  });
  let commits: { shas: string[]; truncated: boolean };
  let open: { mrs: MrFields[]; complete: boolean };
  try {
    [commits, open] = await Promise.all([
      reader.getMrCommitShas(mr.iid),
      reader.listOpenMrsInto(mr.targetBranch),
    ]);
  } catch (e) {
    return fail(safeMsg(e));
  }
  if (commits.truncated) return fail('the MR has too many commits to verify');
  if (!open.complete) return fail('the open MR list could not be read completely');

  const others = open.mrs.filter((m) => m.iid !== mr.iid);
  if (others.some((m) => !m.headSha)) return fail('an open MR has no head SHA in GitLab’s answer');

  let past: Map<number, string[]>;
  try {
    past = await livePastHeads(
      reader,
      others.map((m) => ({ iid: m.iid, headSha: m.headSha ?? null })),
      opts.store,
      opts.repoId,
    );
  } catch (e) {
    return fail(safeMsg(e));
  }

  const candidates: {
    key: string;
    iid: number | null;
    branch: string;
    headSha: string | null;
    pastHeads: string[] | null;
  }[] = others.map((m) => ({
    key: `!${m.iid}`,
    iid: m.iid,
    branch: m.sourceBranch,
    headSha: m.headSha ?? null,
    pastHeads: past.get(m.iid) ?? null,
  }));
  if (opts.branchHeads) {
    let heads: readonly { branch: string; sha: string }[];
    try {
      heads = await opts.branchHeads();
    } catch (e) {
      return fail(safeMsg(e));
    }
    const withMr = new Set([mr.sourceBranch, ...others.map((m) => m.sourceBranch)]);
    for (const h of heads) {
      if (withMr.has(h.branch)) continue;
      // A pushed branch without MR has no versions: only its current head links (a moved one goes unseen).
      candidates.push({
        key: `branch:${h.branch}`,
        iid: null,
        branch: h.branch,
        headSha: h.sha,
        pastHeads: null,
      });
    }
  }

  const headSha = mr.headSha ?? commits.shas[0] ?? null;
  const parents = ancestorsOf({ key: `!${mr.iid}`, headSha, commits: commits.shas }, candidates);
  const openParents: { iid: number | null; branch: string; moved?: boolean; merged?: boolean }[] =
    parents.map((p) => ({
      iid: p.iid,
      branch: p.branch,
      ...(p.match === 'moved' ? { moved: true } : {}),
    }));

  // A moved parent that is no longer open (merged): only the stored marker remembers it. Verify it live.
  let marker: StaleParent | null = null;
  if (opts.store && opts.repoId) {
    try {
      marker =
        opts.store.db
          .select({ m: mrCommits.staleParent })
          .from(mrCommits)
          .where(and(eq(mrCommits.repoId, opts.repoId), eq(mrCommits.iid, mr.iid)))
          .get()?.m ?? null;
    } catch {
      marker = null;
    }
  }
  if (marker && headSha && !others.some((m) => m.iid === marker.parentIid)) {
    try {
      if (!(await holds(reader, headSha, marker.parentHead))) {
        openParents.push({
          iid: marker.parentIid,
          branch: marker.parentBranch,
          moved: true,
          merged: true,
        });
      }
    } catch (e) {
      return fail(safeMsg(e));
    }
  }

  if (opts.store && opts.repoId && headSha) {
    try {
      saveMrCommits(opts.store, opts.repoId, mr.iid, headSha, commits.shas, opts.now ?? Date.now());
      // A moved parent seen live: remember it, so its merge cannot make this MR look ready.
      const moved = parents.find((p) => p.match === 'moved' && p.iid !== null);
      if (moved && moved.headSha) {
        const next: StaleParent = {
          parentIid: moved.iid!,
          parentBranch: moved.branch,
          oldBase: moved.baseSha,
          parentHead: moved.headSha.toLowerCase(),
          targetBranch: mr.targetBranch,
        };
        if (!sameMarker(marker, next)) writeMarker(opts.store, opts.repoId, mr.iid, next);
      }
    } catch {
      /* the cache is cosmetic */
    }
  }

  return { status: 'ok', openParents, commitCount: commits.shas.length };
}

export function saveMrCommits(
  store: AppDb,
  repoId: string,
  iid: number,
  headSha: string,
  shas: readonly string[],
  now: number,
  pastHeads?: readonly string[] | null,
): void {
  // Without past heads, a moved head makes the stored ones incomplete: clear them so the next sync re-reads.
  let past: { pastHeads: string[] | null } | Record<string, never> = {};
  if (pastHeads !== undefined) past = { pastHeads: pastHeads ? [...pastHeads] : null };
  else {
    const row = store.db
      .select({ headSha: mrCommits.headSha })
      .from(mrCommits)
      .where(and(eq(mrCommits.repoId, repoId), eq(mrCommits.iid, iid)))
      .get();
    if (row && row.headSha.toLowerCase() !== headSha.toLowerCase()) past = { pastHeads: null };
  }
  store.db
    .insert(mrCommits)
    .values({ repoId, iid, headSha, shas: [...shas], fetchedAt: now, ...past })
    .onConflictDoUpdate({
      target: [mrCommits.repoId, mrCommits.iid],
      set: { headSha, shas: [...shas], fetchedAt: now, ...past },
    })
    .run();
}

/**
 * Keeps `mr_commits` current for one open MR (called from the MR sync). Re-reads only when the head moved, or once
 * when the past heads were never read. The past heads come from the diff versions, with the old cached head added
 * (so a failed versions read still remembers the previous push).
 * Never throws: a failure leaves the old row (the list layout is cosmetic; the gate reads live).
 * Returns the old head when the head moved (null otherwise), for the restack trigger.
 */
export async function refreshMrCommits(
  reader: Pick<StackReader, 'getMrCommitShas' | 'getMrVersions' | 'compare'>,
  store: AppDb,
  repoId: string,
  f: Pick<MrFields, 'iid' | 'state' | 'headSha'>,
  now: number,
): Promise<{ movedFrom: string } | null> {
  if (f.state !== 'opened' || !f.headSha) return null;
  try {
    const row = store.db
      .select({
        headSha: mrCommits.headSha,
        pastHeads: mrCommits.pastHeads,
        staleParent: mrCommits.staleParent,
      })
      .from(mrCommits)
      .where(and(eq(mrCommits.repoId, repoId), eq(mrCommits.iid, f.iid)))
      .get();
    if (row?.staleParent)
      await settleMergedMarker(reader, store, repoId, f.iid, f.headSha, row.staleParent);
    const same = !!row && row.headSha.toLowerCase() === f.headSha.toLowerCase();
    if (same && row.pastHeads) return null;
    let past: string[] | null = null;
    if (reader.getMrVersions) {
      past = await reader.getMrVersions(f.iid).then(
        (v) => pastHeadsOf(v, f.headSha!),
        () => null,
      );
    }
    if (same) {
      // Head unchanged, past heads never read: store them only when the versions read worked.
      if (!past) return null;
      store.db
        .update(mrCommits)
        .set({ pastHeads: past })
        .where(and(eq(mrCommits.repoId, repoId), eq(mrCommits.iid, f.iid)))
        .run();
      return null;
    }
    // The head this row had is the previous push. Versions unreadable: store null, so the live gate never trusts an
    // incomplete list and the next sync reads the versions again.
    if (past && row) past = [...new Set([...past, row.headSha.toLowerCase()])];
    const { shas, truncated } = await reader.getMrCommitShas(f.iid);
    if (truncated) return null;
    saveMrCommits(store, repoId, f.iid, f.headSha, shas, now, past);
    reconcileStaleMarkers(store, repoId);
    if (!row) return null;
    emitMrHeadMoved({ repoId, iid: f.iid, oldHead: row.headSha, newHead: f.headSha });
    return { movedFrom: row.headSha };
  } catch {
    /* cosmetic cache */
    return null;
  }
}

/**
 * A marker whose parent is no longer open: clear it when the parent was closed without merging, or when this MR's
 * head now holds the parent's final head (it was restacked). A failed read keeps it (fail closed).
 */
async function settleMergedMarker(
  reader: Pick<StackReader, 'compare'>,
  store: AppDb,
  repoId: string,
  iid: number,
  head: string,
  marker: StaleParent,
): Promise<void> {
  const parent = store.db
    .select({ state: mrs.state })
    .from(mrs)
    .where(and(eq(mrs.repoId, repoId), eq(mrs.iid, marker.parentIid)))
    .get();
  if (!parent || parent.state === 'opened' || parent.state === 'locked') return;
  if (parent.state === 'closed') {
    writeMarker(store, repoId, iid, null);
    return;
  }
  try {
    if (await holds(reader, head, marker.parentHead)) writeMarker(store, repoId, iid, null);
  } catch {
    /* keep it */
  }
}

/**
 * Records "built on an old parent head" for every open MR of `repoId` whose open parent moved, and keeps the
 * parent's head in it current. Clears a marker whose parent is open and no longer moved, or was closed. A marker
 * whose parent MERGED stays: `settleMergedMarker` clears it once the MR holds the parent's final head.
 * Writes only what changed. Never throws.
 */
export function reconcileStaleMarkers(store: AppDb, repoId: string): void {
  try {
    const rows = store.db
      .select({
        iid: mrs.iid,
        state: mrs.state,
        sourceBranch: mrs.sourceBranch,
        targetBranch: mrs.targetBranch,
      })
      .from(mrs)
      .where(eq(mrs.repoId, repoId))
      .all();
    const stateOf = new Map(rows.map((r) => [r.iid, r.state] as const));
    const open = rows.filter((r) => r.state === 'opened' || r.state === 'locked');
    const cache = new Map(
      store.db
        .select()
        .from(mrCommits)
        .where(eq(mrCommits.repoId, repoId))
        .all()
        .map((r) => [r.iid, r] as const),
    );
    const nodes: StackInputNode[] = open.map((m) => {
      const c = cache.get(m.iid);
      return {
        key: `!${m.iid}`,
        iid: m.iid,
        branch: m.sourceBranch,
        headSha: c?.headSha ?? null,
        commits: c?.shas ?? null,
        pastHeads: c?.pastHeads ?? null,
      };
    });
    const byKey = new Map(nodes.map((n) => [n.key, n] as const));
    for (const p of buildStackForest(nodes)) {
      const self = byKey.get(p.key)!;
      const row = cache.get(self.iid!);
      if (!row) continue;
      const target = open.find((m) => m.iid === self.iid)!.targetBranch;
      const parent = p.parentKey ? byKey.get(p.parentKey) : undefined;
      let next: StaleParent | null = row.staleParent ?? null;
      if (p.parentMoved && parent?.iid && parent.headSha && p.parentBaseSha) {
        next = {
          parentIid: parent.iid,
          parentBranch: parent.branch,
          oldBase: p.parentBaseSha,
          parentHead: parent.headSha.toLowerCase(),
          targetBranch: target,
        };
      } else if (next) {
        const st = stateOf.get(next.parentIid);
        const parentOpen = st === 'opened' || st === 'locked';
        // Open and not moved any more = restacked. Closed = abandoned (today's rules apply).
        if (parentOpen || st === 'closed') next = null;
        // The commits are not cached yet: no conclusion either way.
        if (parentOpen && self.commits === null) next = row.staleParent ?? null;
      }
      if (!sameMarker(row.staleParent, next)) writeMarker(store, repoId, self.iid!, next);
    }
  } catch {
    /* cosmetic cache; the live gate re-checks */
  }
}

// ───────────────────────────── restack hooks ─────────────────────────────

/** Head moves seen by the MR sync (`refreshMrCommits`), for the restack service. In-process only. */
type HeadMoved = (e: { repoId: string; iid: number; oldHead: string; newHead: string }) => void;
const headMovedListeners = new Set<HeadMoved>();

export function onMrHeadMoved(fn: HeadMoved): () => void {
  headMovedListeners.add(fn);
  return () => headMovedListeners.delete(fn);
}

export function emitMrHeadMoved(e: Parameters<HeadMoved>[0]): void {
  for (const fn of headMovedListeners) {
    try {
      fn(e);
    } catch {
      /* a listener never fails the sync */
    }
  }
}

/** Restack state per child MR (`<repoId>!<iid>`), shown on the stack. In memory: a restart forgets it. */
const restackStates = new Map<string, NonNullable<MrStackRef['restack']>>();

export function setRestackState(
  repoId: string,
  iid: number,
  state: NonNullable<MrStackRef['restack']> | null,
): void {
  if (state) restackStates.set(`${repoId}!${iid}`, state);
  else restackStates.delete(`${repoId}!${iid}`);
}

/** Open MRs stacked directly on `branch` (its children), for the "do not touch them" line in session prompts. */
export function stackedChildrenOf(store: AppDb, repoId: string, branch: string): string[] {
  try {
    return repoStackMembers(store, repoId)
      .filter((m) => m.parentBranch === branch)
      .map((m) => `!${m.iid} (${m.branch})`);
  } catch {
    return [];
  }
}

export function getRestackState(repoId: string, iid: number): MrStackRef['restack'] {
  return restackStates.get(`${repoId}!${iid}`) ?? null;
}

/** One open MR of a repo placed in its stack, with what the restack needs. */
export interface StackMember {
  iid: number;
  branch: string;
  headSha: string | null;
  commits: readonly string[] | null;
  author: string | null;
  parentIid: number | null;
  parentBranch: string | null;
  parentMoved: boolean;
  parentBaseSha: string | null;
  targetBranch: string;
  /** The moved parent was merged: this MR must be restacked onto `targetBranch`. */
  parentMerged: boolean;
}

/** The cached stack forest of one repo's open MRs (pushed branches without MR left out). */
export function repoStackMembers(store: AppDb, repoId: string): StackMember[] {
  const open = store.db
    .select({
      iid: mrs.iid,
      sourceBranch: mrs.sourceBranch,
      targetBranch: mrs.targetBranch,
      author: mrs.author,
    })
    .from(mrs)
    .where(and(eq(mrs.repoId, repoId), inArray(mrs.state, ['opened', 'locked'])))
    .all();
  const commits = new Map(
    store.db
      .select()
      .from(mrCommits)
      .where(eq(mrCommits.repoId, repoId))
      .all()
      .map((r) => [r.iid, r] as const),
  );
  const nodes: (StackInputNode & {
    iid: number;
    author: string | null;
    target: string;
    marker: StaleParent | null;
  })[] = open.map((m) => {
    const c = commits.get(m.iid);
    return {
      key: `!${m.iid}`,
      iid: m.iid,
      branch: m.sourceBranch,
      headSha: c?.headSha ?? null,
      commits: c?.shas ?? null,
      pastHeads: c?.pastHeads ?? null,
      author: m.author ?? null,
      target: m.targetBranch,
      marker: c?.staleParent ?? null,
    };
  });
  const byKey = new Map(nodes.map((n) => [n.key, n] as const));
  const openIids = new Set(nodes.map((n) => n.iid));
  return buildStackForest(nodes).map((p) => {
    const self = byKey.get(p.key)!;
    const parent = p.parentKey ? byKey.get(p.parentKey) : undefined;
    // The moved parent merged: no open parent left, the marker keeps the link.
    const merged = !parent && !!self.marker && !openIids.has(self.marker.parentIid);
    return {
      iid: self.iid,
      branch: self.branch,
      headSha: self.headSha,
      commits: self.commits,
      author: self.author,
      parentIid: merged ? self.marker!.parentIid : (parent?.iid ?? null),
      parentBranch: merged ? self.marker!.parentBranch : (parent?.branch ?? null),
      parentMoved: merged || p.parentMoved,
      parentBaseSha: merged ? self.marker!.oldBase : p.parentBaseSha,
      targetBranch: self.target,
      parentMerged: merged,
    };
  });
}

export interface StackLayout {
  refs: Map<string, MrStackRef>;
  stacks: MrStack[];
}

/**
 * Stack layout of the CACHED open MRs (+ optional pushed branches without MR). Key of `refs` is
 * `<repoId>!<iid>`. MRs whose commits are not cached yet are laid out alone with `commitCount: null`.
 */
export function loadStackRefs(
  store: AppDb,
  extraBranches: readonly {
    repoId: string;
    branch: string;
    sha: string;
    commits: string[] | null;
  }[] = [],
): StackLayout {
  const open = store.db
    .select({
      repoId: mrs.repoId,
      iid: mrs.iid,
      sourceBranch: mrs.sourceBranch,
      targetBranch: mrs.targetBranch,
    })
    .from(mrs)
    .where(inArray(mrs.state, ['opened', 'locked']))
    .all();
  for (const repoId of new Set(open.map((m) => m.repoId))) reconcileStaleMarkers(store, repoId);
  const commits = new Map(
    store.db
      .select()
      .from(mrCommits)
      .all()
      .map((r) => [`${r.repoId}!${r.iid}`, r] as const),
  );
  const byRepo = new Map<string, StackInputNode[]>();
  const push = (repoId: string, n: StackInputNode) => {
    const list = byRepo.get(repoId);
    if (list) list.push(n);
    else byRepo.set(repoId, [n]);
  };
  for (const m of open) {
    const c = commits.get(`${m.repoId}!${m.iid}`);
    push(m.repoId, {
      key: `!${m.iid}`,
      iid: m.iid,
      branch: m.sourceBranch,
      headSha: c?.headSha ?? null,
      commits: c?.shas ?? null,
      pastHeads: c?.pastHeads ?? null,
    });
  }
  for (const b of extraBranches) {
    const taken = (byRepo.get(b.repoId) ?? []).some((n) => n.branch === b.branch);
    if (taken) continue;
    push(b.repoId, {
      key: `branch:${b.branch}`,
      iid: null,
      branch: b.branch,
      headSha: b.sha,
      commits: b.commits,
    });
  }

  const refs = new Map<string, MrStackRef>();
  const stacks: MrStack[] = [];
  for (const [repoId, nodes] of byRepo) {
    const placements = buildStackForest(nodes);
    const byKey = new Map(nodes.map((n) => [n.key, n] as const));
    const size = new Map<string, number>();
    for (const p of placements) size.set(p.rootKey, (size.get(p.rootKey) ?? 0) + 1);
    const openIids = new Set(nodes.map((n) => n.iid));
    for (const p of placements) {
      const self = byKey.get(p.key)!;
      const parent = p.parentKey ? byKey.get(p.parentKey) : undefined;
      // Its moved parent merged: still "restack needed" (onto the target) until the marker clears.
      const marker =
        !parent && self.iid !== null
          ? (commits.get(`${repoId}!${self.iid}`)?.staleParent ?? null)
          : null;
      const merged = !!marker && !openIids.has(marker.parentIid);
      const moved = merged || p.parentMoved;
      refs.set(self.iid !== null ? `${repoId}!${self.iid}` : `${repoId}:${self.branch}`, {
        groupId: `${repoId}:${p.rootKey}`,
        position: p.position,
        size: size.get(p.rootKey) ?? 1,
        parentIid: merged ? marker.parentIid : (parent?.iid ?? null),
        parentBranch: merged ? marker.parentBranch : (parent?.branch ?? null),
        parentHasMr: parent ? parent.iid !== null : true,
        blocked: !!parent || merged || self.commits === null,
        commitCount: self.commits ? self.commits.length : null,
        parentMoved: moved,
        ...(merged ? { parentMerged: true } : {}),
        restack:
          self.iid !== null && moved ? (restackStates.get(`${repoId}!${self.iid}`) ?? null) : null,
      });
    }
    stacks.push(...stacksOf(repoId, nodes, placements));
  }
  return { refs, stacks };
}
