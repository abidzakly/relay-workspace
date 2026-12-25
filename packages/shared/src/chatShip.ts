import { z } from 'zod';
import type { CockpitSession } from './cockpit';

/**
 * Chat ship status: PRs/MRs detected from agent output, git state for unshipped work, and stable sidebar grouping.
 * Chats only; the host keeps `ship` on the session row and the web sorts by `shipStatus`.
 */

export const ChatPrSchema = z.object({
  provider: z.enum(['github', 'gitlab']),
  repo: z.string().min(1).max(300),
  number: z.number().int().positive(),
  url: z.string().url().max(500),
  state: z.enum(['open', 'merged', 'closed']),
  review: z.enum(['required', 'changes', 'approved']).optional(),
  mergeable: z.enum(['clean', 'conflict', 'unknown']).optional(),
  checks: z.enum(['pass', 'fail', 'pending']).optional(),
  checkedAt: z.number().int().nonnegative(),
});
export type ChatPr = z.infer<typeof ChatPrSchema>;

export const ChatUnshippedSchema = z.object({
  repo: z.string().min(1).max(300),
  dir: z.string().min(1).max(1024),
  dirty: z.boolean(),
  ahead: z.number().int().nonnegative(),
});
export type ChatUnshipped = z.infer<typeof ChatUnshippedSchema>;

export const ChatShipSchema = z.object({
  prs: z.array(ChatPrSchema).default([]),
  unshipped: ChatUnshippedSchema.nullable().optional(),
  /** User dismissed "Not shipped" / PR warnings until the next edit or PR. */
  doneAt: z.number().int().nonnegative().optional(),
  /** Host set when a turn ended with an open PR (for notifications). */
  turnUnmergedAt: z.number().int().nonnegative().optional(),
});
export type ChatShip = z.infer<typeof ChatShipSchema>;

export type ShipStatus = 'needs-you' | 'running' | 'unmerged' | 'unshipped' | 'done';

export const SHIP_GROUP_RANK: Record<ShipStatus, number> = {
  'needs-you': 0,
  running: 1,
  unmerged: 2,
  unshipped: 3,
  done: 4,
};

const GH_PR_RE = /https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)/gi;
const GL_MR_RE = /https?:\/\/[^/\s]+\/([^/\s]+(?:\/[^/\s]+)*)\/-\/merge_requests\/(\d+)/gi;

/** Every GitHub/GitLab PR URL in a shell/tool line. Pure. */
export function parsePrUrls(text: string): Omit<ChatPr, 'state' | 'checkedAt'>[] {
  const out: Omit<ChatPr, 'state' | 'checkedAt'>[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(GH_PR_RE)) {
    const url = m[0]!;
    if (seen.has(url)) continue;
    seen.add(url);
    const owner = m[1]!;
    const repo = m[2]!.replace(/\.git$/, '');
    out.push({
      provider: 'github',
      repo: `${owner}/${repo}`,
      number: Number(m[3]!),
      url,
    });
  }
  for (const m of text.matchAll(GL_MR_RE)) {
    const url = m[0]!;
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({
      provider: 'gitlab',
      repo: m[1]!,
      number: Number(m[2]!),
      url,
    });
  }
  return out;
}

const SHIP_CMD =
  /\b(gh\s+pr\s+(create|merge|view|checks)|glab\s+mr\s+(create|merge|view)|git\s+push\b)/i;
const COMMIT_CMD = /\bgit\s+commit\b/i;
const EDIT_TOOLS = new Set(['Edit', 'Write', 'StrReplace', 'apply_patch']);

/** Commands that change what is committed or pushed without editing a file: the git check runs again after them. */
const GIT_STATE_CMD =
  /\bgit\s+(push|pull|fetch|checkout|switch|reset|merge|rebase|stash|restore|rm|clean)\b|\b(gh\s+pr\s+(create|merge)|glab\s+mr\s+(create|merge))\b/i;

export function isShipCommand(cmd: string): boolean {
  return SHIP_CMD.test(cmd);
}

export function changesGitState(cmd: string): boolean {
  return GIT_STATE_CMD.test(cmd);
}

/** Work not shipped yet that still counts (a dismissed warning does not). */
export function hasUnshipped(ship: ChatShip | undefined): boolean {
  const u = ship?.unshipped;
  return !!u && (u.dirty || u.ahead > 0) && !isDismissed(ship);
}

/** The chat already shipped through a PR that was merged: what is left came after it. */
export function hasMergedPr(ship: ChatShip | undefined): boolean {
  return (ship?.prs ?? []).some((p) => p.state === 'merged');
}

export function isEditTool(name: string, summary: string): boolean {
  if (EDIT_TOOLS.has(name)) return true;
  return COMMIT_CMD.test(summary);
}

export function extractGitDir(summary: string, fallback: string): string {
  const cd = /\bcd\s+([^\s;&|]+)/.exec(summary);
  if (cd) return cd[1]!.replace(/^~/, process.env.HOME ?? '');
  const gc = /\bgit\s+(?:-C\s+)?(["']?)([^\s"']+)\1/.exec(summary);
  if (gc) return gc[2]!.replace(/^~/, process.env.HOME ?? '');
  return fallback;
}

function primaryPr(prs: readonly ChatPr[]): ChatPr | null {
  if (prs.length === 0) return null;
  const open = prs.filter((p) => p.state === 'open');
  if (open.length > 0) return open[open.length - 1]!;
  return prs[prs.length - 1]!;
}

function prNeedsYou(pr: ChatPr): boolean {
  if (pr.state === 'closed') return true;
  if (pr.state !== 'open') return false;
  if (pr.review === 'required' || pr.review === 'changes') return true;
  if (pr.mergeable === 'conflict') return true;
  if (pr.checks === 'fail') return true;
  return false;
}

export function hasOpenPr(ship: ChatShip | undefined): boolean {
  return (ship?.prs ?? []).some((p) => p.state === 'open');
}

export function isDismissed(ship: ChatShip | undefined): boolean {
  return ship?.doneAt != null;
}

type ShipSession = Pick<
  CockpitSession,
  | 'state'
  | 'waiting'
  | 'exitCode'
  | 'lastOutputAt'
  | 'restorable'
  | 'asking'
  | 'seen'
  | 'ship'
  | 'tasks'
>;

function sessionHelper(s: ShipSession): 'needs-you' | 'working' | 'start' | 'other' {
  if (s.state === 'exited' && s.restorable) return 'other';
  if (s.state === 'exited') return 'other';
  if (s.waiting) {
    if (s.asking !== false) return 'needs-you';
    return 'other';
  }
  if (s.lastOutputAt === null) return 'start';
  return s.state === 'running' ? 'working' : 'other';
}

/**
 * Sidebar group for a chat. Agent `needs-you` and PR blockers beat running; dismissed hides unshipped until new work.
 */
export function shipStatus(s: ShipSession): ShipStatus {
  const ship = s.ship;
  const dismissed = isDismissed(ship);
  const help = sessionHelper(s);
  if (help === 'needs-you') return 'needs-you';

  const pr = primaryPr(ship?.prs ?? []);
  if (pr && prNeedsYou(pr) && !dismissed) return 'needs-you';

  if (help === 'working' || help === 'start') return 'running';

  if (pr?.state === 'open' && !dismissed) return 'unmerged';

  if (
    !dismissed &&
    ship?.unshipped &&
    (ship.unshipped.dirty || ship.unshipped.ahead > 0) &&
    !hasOpenPr(ship)
  ) {
    return 'unshipped';
  }

  return 'done';
}

/** Sort key inside a section: group rank, then newest first by startedAt. */
export function compareByShip(
  a: Pick<CockpitSession, 'startedAt' | 'ship'> & ShipSession,
  b: Pick<CockpitSession, 'startedAt' | 'ship'> & ShipSession,
): number {
  const ga = SHIP_GROUP_RANK[shipStatus(a)];
  const gb = SHIP_GROUP_RANK[shipStatus(b)];
  if (ga !== gb) return ga - gb;
  return b.startedAt - a.startedAt;
}

/** Checklist looks complete only when tasks are done and ship is not blocking. */
export function tasksShipComplete(s: Pick<CockpitSession, 'tasks' | 'ship'>): boolean {
  const ship = s.ship;
  if (hasOpenPr(ship)) return false;
  if (ship?.unshipped && (ship.unshipped.dirty || ship.unshipped.ahead > 0) && !isDismissed(ship)) {
    return false;
  }
  const tasks = s.tasks;
  if (!tasks) return true;
  return tasks.done === tasks.total;
}

export function relayShipInstruction(): string {
  return `Ship (Relay): when a chat changes files in a git repo, end the checklist with "Open PR" and "Merge PR". Check those items only after \`gh pr create\` / \`glab mr create\` and merge succeed. Relay tracks PR state and does not treat the checklist as complete until the PR is merged (or you mark the chat done).`;
}
