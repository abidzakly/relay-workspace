/**
 * The bulk start's stacking plan, as pure functions over its rows. A row can start "after" another row: its branch
 * then starts from that card's branch once it is pushed. Stacking needs one repo, so a stack across workspaces moves
 * the stacked card (and the cards stacked on it) into the other card's workspace.
 */

export interface PlanRow {
  card: { id: string; title: string };
  workspaceId: string;
  /** The row's base branch; '' = the workspace's default once its options load. */
  base: string;
  parentCardId: string | null;
}

/** Whether `cardId` waits (directly or down a chain) on `on`: picking it as `on`'s parent would make a loop. */
export function waitsOn(rows: readonly PlanRow[], cardId: string, on: string): boolean {
  const seen = new Set<string>();
  let cur: string | null = cardId;
  while (cur && !seen.has(cur)) {
    if (cur === on) return true;
    seen.add(cur);
    cur = rows.find((r) => r.card.id === cur)?.parentCardId ?? null;
  }
  return false;
}

/** Why `childId` cannot start after `parentId`, or null when it can. */
export function stackProblem(
  rows: readonly PlanRow[],
  childId: string,
  parentId: string,
): 'self' | 'loop' | null {
  if (childId === parentId) return 'self';
  if (waitsOn(rows, parentId, childId)) return 'loop';
  return null;
}

/** The card ids stacked on `cardId`, at any depth. */
export function descendants(rows: readonly PlanRow[], cardId: string): Set<string> {
  const out = new Set<string>();
  let frontier = [cardId];
  while (frontier.length > 0) {
    const next = rows
      .filter((r) => r.parentCardId !== null && frontier.includes(r.parentCardId))
      .map((r) => r.card.id)
      .filter((id) => !out.has(id));
    next.forEach((id) => out.add(id));
    frontier = next;
  }
  return out;
}

export interface StackOutcome<R extends PlanRow> {
  rows: R[];
  /** The workspace the stacked card moved to, when the stack crossed workspaces. */
  movedTo: string | null;
}

/**
 * `childId` starts after `parentId` (null = straight from the base branch). A stack that would loop leaves the rows as
 * they are. Across workspaces, the child and everything stacked on it move to the parent's workspace.
 */
export function stackOn<R extends PlanRow>(
  rows: readonly R[],
  childId: string,
  parentId: string | null,
): StackOutcome<R> {
  if (parentId === null) {
    return {
      rows: rows.map((r) => (r.card.id === childId ? { ...r, parentCardId: null } : r)),
      movedTo: null,
    };
  }
  if (stackProblem(rows, childId, parentId)) return { rows: [...rows], movedTo: null };
  const parent = rows.find((r) => r.card.id === parentId);
  const child = rows.find((r) => r.card.id === childId);
  if (!parent || !child) return { rows: [...rows], movedTo: null };
  const move = parent.workspaceId !== child.workspaceId;
  const subtree = move ? descendants(rows, childId) : new Set<string>();
  return {
    rows: rows.map((r) => {
      if (r.card.id === childId) {
        return move
          ? { ...r, parentCardId: parentId, workspaceId: parent.workspaceId, base: '' }
          : { ...r, parentCardId: parentId };
      }
      if (subtree.has(r.card.id)) return { ...r, workspaceId: parent.workspaceId, base: '' };
      return r;
    }),
    movedTo: move ? parent.workspaceId : null,
  };
}

export interface PlanNode<R extends PlanRow> {
  row: R;
  depth: number;
  children: PlanNode<R>[];
}

/** The rows as a forest: roots in row order, each card under the card it starts after. */
export function planForest<R extends PlanRow>(rows: readonly R[]): PlanNode<R>[] {
  const ids = new Set(rows.map((r) => r.card.id));
  const build = (row: R, depth: number, seen: Set<string>): PlanNode<R> => ({
    row,
    depth,
    children: rows
      .filter((r) => r.parentCardId === row.card.id && !seen.has(r.card.id))
      .map((r) => build(r, depth + 1, new Set([...seen, r.card.id]))),
  });
  return rows
    .filter((r) => r.parentCardId === null || !ids.has(r.parentCardId))
    .map((r) => build(r, 0, new Set([r.card.id])));
}

/** Depth-first: each card right after the card it starts after. */
export function planOrder<R extends PlanRow>(rows: readonly R[]): { row: R; depth: number }[] {
  const out: { row: R; depth: number }[] = [];
  const walk = (n: PlanNode<R>) => {
    out.push({ row: n.row, depth: n.depth });
    n.children.forEach(walk);
  };
  planForest(rows).forEach(walk);
  return out;
}
