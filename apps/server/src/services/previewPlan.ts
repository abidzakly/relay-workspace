import { and, eq, inArray } from 'drizzle-orm';
import {
  buildStackForest,
  isSafeBranchName,
  type PreviewBranchSource,
  type PreviewCandidate,
  type PreviewCandidates,
  type PreviewItem,
  type PreviewPick,
  type StackInputNode,
  type StackPlacement,
} from '@relay/shared';
import type { ConfigStore } from '../config/store';
import type { AppDb } from '../db';
import { mrCommits, mrs } from '../db/schema';
import { ActionError } from './actionError';

/**
 * QA preview (merge order). The open MRs of a repo, each stack parent before its child, otherwise by MR number, then
 * the repo's other branches, oldest head commit first. MRs are read from the local cache, like the list layout; branches
 * from GitLab, or the bot clone's last fetch when GitLab cannot be reached. The merge itself is local and checked by git.
 */

export interface PreviewMrRow {
  iid: number;
  title: string;
  branch: string;
  draft: boolean;
  hasConflicts: boolean;
  webUrl: string | null;
  headSha: string | null;
  commits: readonly string[] | null;
}

/** A branch as the picker needs it. `protected` / `merged` are false when the source cannot tell. */
export interface PreviewBranchRow {
  name: string;
  protected: boolean;
  merged: boolean;
  committedAt: number | null;
}

export interface PreviewBranchList {
  source: PreviewBranchSource;
  branches: PreviewBranchRow[];
}

/** Lists a repo's branches for the picker. Never throws: a failure is `{ source: 'none', branches: [] }`. */
export type PreviewBranchLister = (
  repoId: string,
  baseBranch: string,
) => Promise<PreviewBranchList>;

/** Pure. A child that is placed under a parent comes after it, whatever the numbers say. */
export function orderForMerge(
  rows: readonly PreviewMrRow[],
): (PreviewMrRow & { parentBranch: string | null })[] {
  const nodes: StackInputNode[] = rows.map((r) => ({
    key: `!${r.iid}`,
    iid: r.iid,
    branch: r.branch,
    headSha: r.headSha,
    commits: r.commits,
  }));
  const placements = new Map<string, StackPlacement>(
    buildStackForest(nodes).map((p) => [p.key, p] as const),
  );
  const byKey = new Map<string, PreviewMrRow>(rows.map((r) => [`!${r.iid}`, r] as const));
  const rootIid = (key: string) => byKey.get(placements.get(key)?.rootKey ?? key)?.iid ?? 0;
  return [...rows]
    .sort((a, b) => {
      const pa = placements.get(`!${a.iid}`);
      const pb = placements.get(`!${b.iid}`);
      return (
        rootIid(`!${a.iid}`) - rootIid(`!${b.iid}`) ||
        (pa?.position ?? 1) - (pb?.position ?? 1) ||
        a.iid - b.iid
      );
    })
    .map((r) => {
      const parentKey = placements.get(`!${r.iid}`)?.parentKey ?? null;
      return { ...r, parentBranch: parentKey ? (byKey.get(parentKey)?.branch ?? null) : null };
    });
}

/**
 * Pure. The branches a preview may merge besides the open MRs: not the base, not merged into it, not protected, not
 * already listed as an MR, and with a name git can be handed safely. Oldest head commit first, unknown last, then by name.
 */
export function plainBranches(
  branches: readonly PreviewBranchRow[],
  baseBranch: string,
  mrBranches: ReadonlySet<string>,
): PreviewBranchRow[] {
  return branches
    .filter(
      (b) =>
        b.name !== baseBranch &&
        !b.merged &&
        !b.protected &&
        !mrBranches.has(b.name) &&
        isSafeBranchName(b.name),
    )
    .sort(
      (a, b) =>
        (a.committedAt ?? Number.MAX_SAFE_INTEGER) - (b.committedAt ?? Number.MAX_SAFE_INTEGER) ||
        a.name.localeCompare(b.name),
    );
}

/** Pure. `git branch -r --format=%(refname:lstrip=3)%09%(committerdate:unix)` output → rows (`origin/HEAD` dropped). */
export function parseOriginBranches(stdout: string): PreviewBranchRow[] {
  return stdout.split('\n').flatMap((line) => {
    const [name = '', at = ''] = line.trim().split('\t');
    if (name === '' || name === 'HEAD') return [];
    const seconds = Number(at);
    return [
      {
        name,
        protected: false,
        merged: false,
        committedAt: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null,
      },
    ];
  });
}

function openRows(store: AppDb, repoId: string, baseBranch: string): PreviewMrRow[] {
  const rows = store.db
    .select()
    .from(mrs)
    .where(
      and(
        eq(mrs.repoId, repoId),
        eq(mrs.targetBranch, baseBranch),
        inArray(mrs.state, ['opened', 'locked']),
      ),
    )
    .all();
  const commits = new Map(
    store.db
      .select()
      .from(mrCommits)
      .where(eq(mrCommits.repoId, repoId))
      .all()
      .map((c) => [c.iid, c] as const),
  );
  return rows.map((m) => ({
    iid: m.iid,
    title: m.title,
    branch: m.sourceBranch,
    draft: m.draft,
    hasConflicts: m.hasConflicts,
    webUrl: m.webUrl,
    headSha: commits.get(m.iid)?.headSha ?? null,
    commits: commits.get(m.iid)?.shas ?? null,
  }));
}

function baseOf(config: Pick<ConfigStore, 'getRepo'>, repoId: string): string {
  const repo = config.getRepo(repoId);
  if (!repo) throw new ActionError(404, 'repo_not_found', 'Unknown repo');
  return repo.baseBranch;
}

export async function listPreviewCandidates(
  store: AppDb,
  config: Pick<ConfigStore, 'getRepo'>,
  repoId: string,
  listBranches?: PreviewBranchLister,
): Promise<PreviewCandidates> {
  const baseBranch = baseOf(config, repoId);
  const ordered = orderForMerge(openRows(store, repoId, baseBranch));
  const listed: PreviewBranchList = listBranches
    ? await listBranches(repoId, baseBranch)
    : { source: 'none', branches: [] };
  const known = new Map(listed.branches.map((b) => [b.name, b] as const));
  const mrItems: PreviewCandidate[] = ordered.map((r) => ({
    kind: 'mr',
    iid: r.iid,
    title: r.title,
    branch: r.branch,
    draft: r.draft,
    hasConflicts: r.hasConflicts,
    order: 0,
    parentBranch: r.parentBranch,
    webUrl: r.webUrl,
    committedAt: known.get(r.branch)?.committedAt ?? null,
  }));
  const branchItems: PreviewCandidate[] = plainBranches(
    listed.branches,
    baseBranch,
    new Set(ordered.map((r) => r.branch)),
  ).map((b) => ({
    kind: 'branch',
    iid: null,
    title: '',
    branch: b.name,
    draft: false,
    hasConflicts: false,
    order: 0,
    parentBranch: null,
    webUrl: null,
    committedAt: b.committedAt,
  }));
  const items = [...mrItems, ...branchItems].map((c, i) => ({ ...c, order: i + 1 }));
  return { baseBranch, items, branchesSource: listed.source };
}

/**
 * The picked MRs and branches, in the order sent. An MR must still be open on the base. A branch must not be the base
 * and must have a usable name; one that is the source of an open MR counts as that MR. Whether it is still on origin is
 * checked by the build, right before it merges.
 */
export function resolvePreviewItems(
  store: AppDb,
  config: Pick<ConfigStore, 'getRepo'>,
  repoId: string,
  picks: readonly PreviewPick[],
): PreviewItem[] {
  const baseBranch = baseOf(config, repoId);
  const open = openRows(store, repoId, baseBranch);
  const byIid = new Map(open.map((r) => [r.iid, r] as const));
  const byBranch = new Map(open.map((r) => [r.branch, r] as const));

  const missing = picks.flatMap((p) => (p.kind === 'mr' && !byIid.has(p.iid) ? [p.iid] : []));
  if (missing.length > 0) {
    throw new ActionError(
      409,
      'mr_not_open',
      `Not open on ${baseBranch}: ${missing.map((i) => `!${i}`).join(', ')}. Refresh the list.`,
    );
  }

  const out: PreviewItem[] = [];
  const seen = new Set<string>();
  for (const p of picks) {
    const mr = p.kind === 'mr' ? byIid.get(p.iid) : byBranch.get(p.name);
    const branch = mr ? mr.branch : p.kind === 'branch' ? p.name : '';
    const label = mr ? `!${mr.iid}` : branch;
    if (!isSafeBranchName(branch)) {
      throw new ActionError(422, 'unsafe_branch', `${label} has a branch name that cannot be used`);
    }
    if (branch === baseBranch) {
      throw new ActionError(
        422,
        'base_branch_picked',
        `${baseBranch} is the base: it is already in the preview`,
      );
    }
    if (seen.has(branch)) {
      throw new ActionError(422, 'duplicate_branch', `${label} is picked twice`);
    }
    seen.add(branch);
    out.push({ iid: mr?.iid ?? null, branch, title: mr?.title ?? '' });
  }
  return out;
}

/** The older request form: the chosen open MRs, in Relay's merge order. */
export function resolvePreviewMrs(
  store: AppDb,
  config: Pick<ConfigStore, 'getRepo'>,
  repoId: string,
  iids: readonly number[],
): PreviewItem[] {
  const chosen = new Set(iids);
  const ordered = orderForMerge(openRows(store, repoId, baseOf(config, repoId)));
  const inOrder = [
    ...ordered.filter((r) => chosen.has(r.iid)).map((r) => r.iid),
    // Not open any more: kept, so resolvePreviewItems names them in its 409.
    ...[...chosen].filter((iid) => !ordered.some((r) => r.iid === iid)),
  ];
  return resolvePreviewItems(
    store,
    config,
    repoId,
    inOrder.map((iid) => ({ kind: 'mr', iid })),
  );
}
