import { z } from 'zod';
import { RepoIdSchema } from './common';

/**
 * Stacked MRs. Every card MR targets `main`; a branch checked out from another
 * card's branch carries that parent's commits, so merging the child would silently merge the parent too.
 *
 * Rule: MR (or pushed branch) A is an ancestor of B  <=>  A's head SHA is one of B's commits (`main...B`).
 * The DIRECT parent is the ancestor whose head appears first in B's commit list (GitLab lists newest first).
 * Merge order is strictly one at a time, parent first; the bottom of a stack (position 1) is the only mergeable one.
 *
 * A parent that got new pushes after the child was built on it (a review fix) no longer has its CURRENT head in the
 * child. It is still the parent when one of its PAST heads (GitLab diff versions) is in the child's commits: a
 * "moved" parent. The direction is decisive, since only the parent's old head is in the child, never the reverse.
 * A moved parent blocks the child like any open parent, until the child is restacked onto the new head.
 */

export interface StackInputNode {
  /** Stable key, e.g. `!12` for an MR or `branch:feat/x` for a pushed branch without MR. */
  key: string;
  iid: number | null;
  branch: string;
  headSha: string | null;
  /** Commits of `target...branch`, newest first; null = unknown (commit list not read). */
  commits: readonly string[] | null;
  /** Earlier heads of this MR (one per push), any order; null/absent = unknown (only the current head counts). */
  pastHeads?: readonly string[] | null;
}

export interface StackPlacement {
  key: string;
  /** Direct parent key, null for a root. */
  parentKey: string | null;
  /** 1 = bottom (the parent, mergeable first), 2 = its child, … */
  position: number;
  /** Key of the root of this node's stack (= own key for a root). */
  rootKey: string;
  /** The parent got new pushes after this node was built on it: restack needed. */
  parentMoved: boolean;
  /** The parent's head this node was built on (its old head when `parentMoved`, else its current head). */
  parentBaseSha: string | null;
}

const lowerSha = (s: string | null | undefined): string | null => (s ? s.toLowerCase() : null);

export type AncestorMatch = 'exact' | 'moved';

/**
 * How `candidate` is an ancestor of a node with `commits`: `exact` = its current head is in them, `moved` = only one
 * of its past heads is. Returns the matched sha (the head the node was built on), or null when not an ancestor.
 */
function matchAncestor(
  commits: readonly string[],
  own: string | null,
  c: { headSha: string | null; pastHeads?: readonly string[] | null },
): { kind: AncestorMatch; sha: string } | null {
  const h = lowerSha(c.headSha);
  if (!h || h === own) return null;
  if (commits.includes(h)) return { kind: 'exact', sha: h };
  // Newest commit first: the nearest past head is the one the node was built on.
  const past = new Set((c.pastHeads ?? []).map((p) => p.toLowerCase()).filter((p) => p !== own));
  if (past.size === 0) return null;
  const sha = commits.find((x) => past.has(x));
  return sha ? { kind: 'moved', sha } : null;
}

/** All open ancestors of `self` among `candidates` (current head, or a past head, found in self's commits). Pure. */
export function ancestorsOf<
  T extends { headSha: string | null; key: string; pastHeads?: readonly string[] | null },
>(
  self: { key: string; headSha: string | null; commits: readonly string[] },
  candidates: readonly T[],
): (T & { match: AncestorMatch; baseSha: string })[] {
  const commits = self.commits.map((c) => c.toLowerCase());
  const own = lowerSha(self.headSha);
  const out: (T & { match: AncestorMatch; baseSha: string })[] = [];
  for (const c of candidates) {
    if (c.key === self.key) continue;
    const m = matchAncestor(commits, own, c);
    if (m) out.push({ ...c, match: m.kind, baseSha: m.sha });
  }
  return out;
}

/**
 * Places every node into a forest. Nodes whose commits are unknown are placed as roots (callers that GATE must
 * treat unknown as blocked; this function only lays out the list). Cycles are impossible with real git history
 * but are broken defensively (a node never becomes its own ancestor).
 */
export function buildStackForest(nodes: readonly StackInputNode[]): StackPlacement[] {
  const byKey = new Map(nodes.map((n) => [n.key, n] as const));
  const parent = new Map<string, string | null>();
  const link = new Map<string, { moved: boolean; baseSha: string }>();
  for (const n of nodes) {
    if (!n.commits) {
      parent.set(n.key, null);
      continue;
    }
    const anc = ancestorsOf({ key: n.key, headSha: n.headSha, commits: n.commits }, nodes);
    if (anc.length === 0) {
      parent.set(n.key, null);
      continue;
    }
    // Nearest = the matched sha appears first (newest) in the node's commits.
    const idx = (a: { baseSha: string }) =>
      n.commits!.findIndex((c) => c.toLowerCase() === a.baseSha);
    anc.sort((a, b) => idx(a) - idx(b) || a.key.localeCompare(b.key));
    const p = anc[0]!;
    parent.set(n.key, p.key);
    link.set(n.key, { moved: p.match === 'moved', baseSha: p.baseSha });
  }
  const out: StackPlacement[] = [];
  for (const n of nodes) {
    let position = 1;
    let rootKey = n.key;
    const seen = new Set<string>([n.key]);
    let p = parent.get(n.key) ?? null;
    while (p && byKey.has(p) && !seen.has(p)) {
      seen.add(p);
      position++;
      rootKey = p;
      p = parent.get(p) ?? null;
    }
    const l = link.get(n.key);
    out.push({
      key: n.key,
      parentKey: parent.get(n.key) ?? null,
      position,
      rootKey,
      parentMoved: l?.moved ?? false,
      parentBaseSha: l?.baseSha ?? null,
    });
  }
  return out;
}

// ───────────────────────────── payload ─────────────────────────────

export const MrStackRefSchema = z.object({
  /** Same for every member of one stack (root key + repo). */
  groupId: z.string(),
  /** 1 = bottom (merge first). */
  position: z.number().int().positive(),
  /** Number of members in the group (1 = not stacked). */
  size: z.number().int().positive(),
  parentIid: z.number().int().positive().nullable(),
  parentBranch: z.string().nullable(),
  /** false = the parent is a pushed branch that has no MR yet. */
  parentHasMr: z.boolean(),
  /** true = an ancestor is still open / has no MR: merging is blocked (cosmetic; the server re-checks live). */
  blocked: z.boolean(),
  /** null = commit list not known yet (treated as blocked by the merge gate). */
  commitCount: z.number().int().nonnegative().nullable(),
  /** The parent got new pushes after this MR was built on it: restack needed before it can merge. */
  parentMoved: z.boolean().optional(),
  /** The moved parent was merged: restack onto the target branch (`parentIid` is that merged MR). */
  parentMerged: z.boolean().optional(),
  /** Restack state of this MR as a child (`null` = nothing pending). */
  restack: z
    .object({
      state: z.enum(['pending', 'running', 'conflict', 'failed']),
      message: z.string().nullable(),
      conflicts: z.array(z.string()),
      /** On a conflict: the commit of this MR that did not apply. */
      commit: z.object({ sha: z.string(), subject: z.string() }).nullable().optional(),
      /** The rebase was clean, but `dart analyze` found errors the restack introduced. */
      analysis: z
        .object({ errors: z.array(z.string()) })
        .nullable()
        .optional(),
      /** Waits for another MR's conflict (an MR below it in the stack). */
      blockedBy: z.number().int().positive().nullable().optional(),
      at: z.number().int().nonnegative(),
    })
    .nullable()
    .optional(),
});
export type MrStackRef = z.infer<typeof MrStackRefSchema>;

export const MrStackNodeSchema = z.object({
  key: z.string(),
  iid: z.number().int().positive().nullable(),
  branch: z.string(),
  parentKey: z.string().nullable(),
  position: z.number().int().positive(),
  parentMoved: z.boolean().optional(),
});
export const MrStackSchema = z.object({
  repoId: RepoIdSchema,
  groupId: z.string(),
  /** Sorted parent → child (position ascending). */
  nodes: z.array(MrStackNodeSchema),
});
export type MrStack = z.infer<typeof MrStackSchema>;

/** Groups placements into stacks of size > 1 (sorted by position). */
export function stacksOf(
  repoId: string,
  nodes: readonly StackInputNode[],
  placements: readonly StackPlacement[],
): MrStack[] {
  const byKey = new Map(nodes.map((n) => [n.key, n] as const));
  const groups = new Map<string, StackPlacement[]>();
  for (const p of placements) {
    const g = groups.get(p.rootKey);
    if (g) g.push(p);
    else groups.set(p.rootKey, [p]);
  }
  const out: MrStack[] = [];
  for (const [root, list] of groups) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.position - b.position || a.key.localeCompare(b.key));
    out.push({
      repoId,
      groupId: `${repoId}:${root}`,
      nodes: list.map((p) => ({
        key: p.key,
        iid: byKey.get(p.key)?.iid ?? null,
        branch: byKey.get(p.key)?.branch ?? p.key,
        parentKey: p.parentKey,
        position: p.position,
        parentMoved: p.parentMoved,
      })),
    });
  }
  return out;
}
