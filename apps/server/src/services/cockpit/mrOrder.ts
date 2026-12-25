import { and, eq, inArray } from 'drizzle-orm';
import type { MrOrderLink, MrOrderResult } from '@relay/shared';
import type { AppDb } from '../../db';
import { mrs } from '../../db/schema';
import { rowToMr } from '../healthReport';
import { loadStackRefs } from '../mrStack';
import type { AiService } from '../ai/aiService';
import type { GitlabService } from '../gitlabService';
import { ActionError } from '../actionError';

/** Most open MRs one analysis reads; the rest are counted as skipped. */
export const MR_ORDER_MAX = 25;
const FILES_MAX = 60;
const COMMITS_MAX = 15;
const SHARED_FILES_SHOWN = 8;
const CONFIDENCE_RANK = { high: 3, medium: 2, low: 1 } as const;

/**
 * Keeps the links that can be applied: both MRs in the batch, no self-link, no duplicate pair, and no loop. Links from
 * git (`fixed`) go in first and always stay; the AI's links follow, most confident first, and one that would close a
 * loop is dropped.
 */
export function cleanMrOrderLinks(
  iids: readonly number[],
  fixed: readonly MrOrderLink[],
  ai: readonly MrOrderLink[],
): MrOrderLink[] {
  const inBatch = new Set(iids);
  const after = new Map<number, Set<number>>(); // parent -> children
  const reaches = (from: number, to: number): boolean => {
    const stack = [from];
    const seen = new Set<number>();
    while (stack.length) {
      const n = stack.pop()!;
      if (n === to) return true;
      if (seen.has(n)) continue;
      seen.add(n);
      stack.push(...(after.get(n) ?? []));
    }
    return false;
  };
  const kept: MrOrderLink[] = [];
  const pairs = new Set<string>();
  const sortedAi = [...ai]
    .filter((l) => l.kind !== 'stack' && l.kind !== 'target')
    .sort((a, b) => CONFIDENCE_RANK[b.confidence] - CONFIDENCE_RANK[a.confidence]);
  for (const l of [...fixed, ...sortedAi]) {
    if (!inBatch.has(l.iid) || !inBatch.has(l.afterIid) || l.iid === l.afterIid) continue;
    const key = `${l.afterIid}>${l.iid}`;
    if (pairs.has(key)) continue;
    if (reaches(l.iid, l.afterIid)) continue; // would close a loop
    pairs.add(key);
    const set = after.get(l.afterIid) ?? new Set<number>();
    set.add(l.iid);
    after.set(l.afterIid, set);
    kept.push(l);
  }
  return kept;
}

/**
 * The merge order: every link's parent before its child; among MRs that are free to go, the AI's rank decides, then
 * the iid.
 */
export function orderMrs(
  iids: readonly number[],
  links: readonly MrOrderLink[],
  aiRank: readonly number[],
): number[] {
  const rank = new Map(aiRank.map((iid, i) => [iid, i] as const));
  const score = (iid: number) => rank.get(iid) ?? Number.MAX_SAFE_INTEGER;
  const indegree = new Map<number, number>(iids.map((iid) => [iid, 0]));
  const children = new Map<number, number[]>();
  for (const l of links) {
    indegree.set(l.iid, (indegree.get(l.iid) ?? 0) + 1);
    children.set(l.afterIid, [...(children.get(l.afterIid) ?? []), l.iid]);
  }
  const ready = iids.filter((iid) => indegree.get(iid) === 0);
  const out: number[] = [];
  while (ready.length) {
    ready.sort((a, b) => score(a) - score(b) || a - b);
    const next = ready.shift()!;
    out.push(next);
    for (const c of children.get(next) ?? []) {
      const d = (indegree.get(c) ?? 0) - 1;
      indegree.set(c, d);
      if (d === 0) ready.push(c);
    }
  }
  return out;
}

/**
 * MR inbox "Merge order": asks the AI in which order to merge one repo's open MRs. Git facts (stacks from commit
 * ancestry, MRs that target another MR's branch) and files changed by more than one MR are computed here and handed
 * to the AI as fixed input; its answer is cleaned so it can never contradict them. Read-only and advisory: the merge
 * gate still checks every merge live.
 */
export async function suggestMrOrder(
  d: { store: AppDb; ai: AiService; gitlab: (repoId: string) => GitlabService },
  input: { repoId: string; fresh?: boolean },
): Promise<MrOrderResult> {
  const rows = d.store.db
    .select()
    .from(mrs)
    .where(and(eq(mrs.repoId, input.repoId), inArray(mrs.state, ['opened', 'locked'])))
    .all()
    .map(rowToMr)
    .sort((a, b) => a.createdAt - b.createdAt);
  if (rows.length < 2) {
    throw new ActionError(400, 'too_few_mrs', 'This repo needs at least two open MRs to order.');
  }
  const batch = rows.slice(0, MR_ORDER_MAX);
  const skipped = rows.length - batch.length;
  const iids = batch.map((m) => m.iid);
  const inBatch = new Set(iids);

  // Git facts: commit-ancestry stacks and MRs that target another MR's source branch.
  const fixed: MrOrderLink[] = [];
  const layout = loadStackRefs(d.store);
  for (const m of batch) {
    const ref = layout.refs.get(`${m.repoId}!${m.iid}`);
    if (ref?.parentIid && inBatch.has(ref.parentIid)) {
      fixed.push({
        iid: m.iid,
        afterIid: ref.parentIid,
        kind: 'stack',
        reason: `Contains the commits of !${ref.parentIid}.`,
        confidence: 'high',
      });
    }
    const target = batch.find((o) => o.iid !== m.iid && o.sourceBranch === m.targetBranch);
    if (target) {
      fixed.push({
        iid: m.iid,
        afterIid: target.iid,
        kind: 'target',
        reason: `Targets ${target.sourceBranch}, the branch of !${target.iid}.`,
        confidence: 'high',
      });
    }
  }

  const svc = d.gitlab(input.repoId);
  const unread: number[] = [];
  const described = await Promise.all(
    batch.map(async (m) => {
      const [files, commits] = await Promise.all([
        svc.getMrFiles(m.iid, { maxFiles: FILES_MAX }).catch(() => null),
        svc.getMrCommits(m.iid).catch(() => null),
      ]);
      if (!files) unread.push(m.iid);
      return {
        iid: m.iid,
        title: m.title,
        sourceBranch: m.sourceBranch,
        targetBranch: m.targetBranch,
        draft: m.draft,
        hasConflicts: m.hasConflicts,
        approvals: m.approvedBy.length,
        pipeline: m.headPipeline?.status ?? null,
        commits: commits?.commits.slice(0, COMMITS_MAX).map((c) => c.title) ?? null,
        files: files?.files.map((f) => f.path) ?? null,
        filesTruncated: files?.truncated ?? false,
      };
    }),
  );

  const sharedFiles: { a: number; b: number; files: string[]; count: number }[] = [];
  for (let i = 0; i < described.length; i++) {
    for (let j = i + 1; j < described.length; j++) {
      const a = described[i]!;
      const b = described[j]!;
      if (!a.files || !b.files) continue;
      const bSet = new Set(b.files);
      const both = a.files.filter((f) => bSet.has(f));
      if (both.length) {
        sharedFiles.push({
          a: a.iid,
          b: b.iid,
          files: both.slice(0, SHARED_FILES_SHOWN),
          count: both.length,
        });
      }
    }
  }

  const { output, cached, generatedBy } = await d.ai.run(
    'mr-order',
    {
      mrs: JSON.stringify(described, null, 1),
      facts: JSON.stringify(
        {
          fixedLinks: fixed.map(({ iid, afterIid, kind }) => ({ iid, afterIid, kind })),
          sharedFiles,
        },
        null,
        1,
      ),
    },
    { fresh: input.fresh },
  );

  const links = cleanMrOrderLinks(iids, fixed, output.links);
  const order = orderMrs(
    iids,
    links,
    output.order.map((o) => o.iid),
  );
  const reasonOf = new Map(output.order.map((o) => [o.iid, o.reason] as const));
  const byIid = new Map(batch.map((m) => [m.iid, m] as const));
  return {
    repoId: input.repoId,
    order: order.map((iid) => {
      const m = byIid.get(iid)!;
      return {
        iid,
        title: m.title,
        sourceBranch: m.sourceBranch,
        targetBranch: m.targetBranch,
        webUrl: m.webUrl,
        draft: m.draft,
        hasConflicts: m.hasConflicts,
        reason: reasonOf.get(iid) ?? '',
      };
    }),
    links,
    risks: output.risks.slice(0, 5),
    summary: output.summary,
    unread,
    skipped,
    cached,
    generatedBy,
  };
}
