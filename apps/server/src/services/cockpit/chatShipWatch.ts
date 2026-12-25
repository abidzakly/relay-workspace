import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import {
  type ChatPr,
  type ChatShip,
  type CockpitSession,
  type ConversationEvent,
  changesGitState,
  extractGitDir,
  hasOpenPr,
  isEditTool,
  isShipCommand,
  parsePrUrls,
} from '@relay/shared';
import { eventLine } from './eventLine';

const exec = promisify(execFile);

type LiveLike = {
  info: CockpitSession;
  shipTools?: Map<string, string>;
  shipGitPending?: boolean;
  shipTurnNotice?: boolean;
};

export interface ShipWatchHooks {
  now(): number;
  setShip(sessionId: string, ship: ChatShip): void;
  record(sessionId: string, line: string): void;
}

function expandPath(p: string): string {
  if (p.startsWith('~/')) return `${homedir()}${p.slice(1)}`;
  return p;
}

function mergeShip(prev: ChatShip | undefined, next: ChatShip): ChatShip {
  return {
    prs: next.prs,
    unshipped: next.unshipped,
    doneAt: next.doneAt,
    turnUnmergedAt: next.turnUnmergedAt ?? prev?.turnUnmergedAt,
  };
}

function ensureShip(s: CockpitSession): ChatShip {
  return s.ship ?? { prs: [] };
}

function upsertPrs(
  ship: ChatShip,
  found: Omit<ChatPr, 'state' | 'checkedAt'>[],
  now: number,
): ChatShip {
  const prs = [...ship.prs];
  for (const f of found) {
    const i = prs.findIndex((p) => p.url === f.url);
    const base: ChatPr =
      i >= 0
        ? { ...prs[i]!, ...f, checkedAt: prs[i]!.checkedAt }
        : { ...f, state: 'open', checkedAt: now };
    if (i >= 0) prs[i] = base;
    else prs.push(base);
  }
  return { ...ship, prs, doneAt: undefined };
}

async function gitUnshipped(dir: string): Promise<ChatShip['unshipped']> {
  const cwd = expandPath(dir);
  if (!existsSync(cwd)) return null;
  try {
    // Tracked files only: untracked output (a test runner's cache, a build folder nobody ignored) is not unshipped work.
    const { stdout: status } = await exec(
      'git',
      ['-C', cwd, 'status', '--porcelain', '--untracked-files=no'],
      { timeout: 15_000 },
    );
    const dirty = status.trim().length > 0;
    let ahead = 0;
    try {
      const { stdout: branch } = await exec(
        'git',
        ['-C', cwd, 'rev-parse', '--abbrev-ref', 'HEAD'],
        { timeout: 10_000 },
      );
      const ref = branch.trim();
      const { stdout: remote } = await exec(
        'git',
        ['-C', cwd, 'rev-list', '--count', `origin/${ref}..HEAD`],
        { timeout: 10_000 },
      );
      ahead = Number(remote.trim()) || 0;
    } catch {
      ahead = 0;
    }
    let repo = cwd;
    try {
      const { stdout: origin } = await exec('git', ['-C', cwd, 'remote', 'get-url', 'origin'], {
        timeout: 10_000,
      });
      repo = origin.trim().replace(/\.git$/, '');
    } catch {
      /* local only */
    }
    if (!dirty && ahead === 0) return null;
    return { repo, dir: cwd, dirty, ahead };
  } catch {
    return null;
  }
}

async function checkGhPr(url: string): Promise<Partial<ChatPr>> {
  const { stdout } = await exec(
    'gh',
    [
      'pr',
      'view',
      url,
      '--json',
      'state,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup',
    ],
    { timeout: 30_000 },
  );
  const j = JSON.parse(stdout) as {
    state: string;
    mergeable: string;
    mergeStateStatus: string;
    reviewDecision: string;
    statusCheckRollup: { state: string }[];
  };
  const state =
    j.state === 'MERGED' ? 'merged' : j.state === 'CLOSED' ? 'closed' : ('open' as const);
  let review: ChatPr['review'];
  if (j.reviewDecision === 'REVIEW_REQUIRED') review = 'required';
  else if (j.reviewDecision === 'CHANGES_REQUESTED') review = 'changes';
  else if (j.reviewDecision === 'APPROVED') review = 'approved';
  let mergeable: ChatPr['mergeable'] = 'unknown';
  if (j.mergeable === 'CONFLICTING' || j.mergeStateStatus === 'DIRTY') mergeable = 'conflict';
  else if (j.mergeable === 'MERGEABLE') mergeable = 'clean';
  let checks: ChatPr['checks'];
  const rollup = j.statusCheckRollup ?? [];
  if (rollup.some((c) => c.state === 'FAILURE' || c.state === 'ERROR')) checks = 'fail';
  else if (rollup.some((c) => c.state === 'PENDING')) checks = 'pending';
  else if (rollup.length > 0) checks = 'pass';
  return { state, review, mergeable, checks };
}

async function checkGlMr(url: string): Promise<Partial<ChatPr>> {
  const { stdout } = await exec('glab', ['mr', 'view', url, '-F', 'json'], { timeout: 30_000 });
  const j = JSON.parse(stdout) as {
    state: string;
    merge_status: string;
    detailed_merge_status: string;
  };
  const state =
    j.state === 'merged' ? 'merged' : j.state === 'closed' ? 'closed' : ('open' as const);
  let mergeable: ChatPr['mergeable'] = 'unknown';
  if (j.merge_status === 'cannot_be_merged' || j.detailed_merge_status === 'conflict')
    mergeable = 'conflict';
  else if (j.merge_status === 'can_be_merged') mergeable = 'clean';
  return { state, mergeable };
}

export async function refreshPr(ship: ChatShip, pr: ChatPr, now: number): Promise<ChatPr> {
  if (pr.state === 'merged') return pr;
  try {
    const patch = pr.provider === 'github' ? await checkGhPr(pr.url) : await checkGlMr(pr.url);
    return { ...pr, ...patch, checkedAt: now };
  } catch {
    return { ...pr, checkedAt: now };
  }
}

export async function refreshShipPrs(ship: ChatShip, now: number): Promise<ChatShip> {
  const prs = await Promise.all(ship.prs.map((p) => refreshPr(ship, p, now)));
  return { ...ship, prs };
}

export class ChatShipWatcher {
  private timer?: NodeJS.Timeout;
  private readonly pendingGit = new Set<string>();

  constructor(private readonly hooks: ShipWatchHooks) {}

  start(poll: () => Iterable<LiveLike>): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(poll), 120_000).unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private async tick(poll: () => Iterable<LiveLike>): Promise<void> {
    const now = this.hooks.now();
    for (const s of poll()) {
      if (!s.info.chat) continue;
      const open = !!s.info.ship?.prs.some((p) => p.state === 'open');
      const unshipped = s.info.ship?.unshipped;
      if (!open && !unshipped) continue;
      let ship = ensureShip(s.info);
      if (open) ship = await refreshShipPrs(ship, now);
      // Work shipped outside the chat (a push from a terminal, a merge on GitHub) clears its warning too.
      if (unshipped) ship = { ...ship, unshipped: await gitUnshipped(unshipped.dir) };
      if (
        JSON.stringify(ship.prs) !== JSON.stringify(s.info.ship?.prs) ||
        JSON.stringify(ship.unshipped ?? null) !== JSON.stringify(unshipped ?? null)
      ) {
        this.hooks.setShip(s.info.id, mergeShip(s.info.ship, ship));
      }
    }
  }

  onLine(s: LiveLike, line: string): void {
    if (!s.info.chat) return;
    let e: ConversationEvent;
    try {
      e = JSON.parse(line) as ConversationEvent;
    } catch {
      return;
    }
    const now = this.hooks.now();
    if (e.k === 'tool') {
      s.shipTools ??= new Map();
      s.shipTools.set(e.id, `${e.name} ${e.summary}`);
      if (isEditTool(e.name, e.summary)) {
        s.shipGitPending = true;
      }
      return;
    }
    if (e.k === 'tool_done') {
      const cmd = s.shipTools?.get(e.id) ?? '';
      const text = `${cmd}\n${e.output ?? ''}`;
      void this.onToolDone(s, text, now);
      return;
    }
    if (e.k === 'turn' && e.outcome === 'done') {
      void this.onTurnDone(s, now);
    }
  }

  private async onToolDone(s: LiveLike, text: string, now: number): Promise<void> {
    let ship = ensureShip(s.info);
    if (isShipCommand(text) || parsePrUrls(text).length > 0) {
      ship = upsertPrs(ship, parsePrUrls(text), now);
      ship = await refreshShipPrs(ship, now);
    }
    // A push, pull, merge or PR merge changes what is shipped as much as an edit does.
    if (isEditTool('', text) || changesGitState(text) || s.shipGitPending) {
      s.shipGitPending = false;
      const dir = extractGitDir(text, s.info.chat!.dir);
      const unshipped = await gitUnshipped(dir);
      ship = { ...ship, unshipped, doneAt: undefined };
    }
    if (JSON.stringify(ship) !== JSON.stringify(s.info.ship ?? { prs: [] })) {
      this.hooks.setShip(s.info.id, mergeShip(s.info.ship, ship));
    }
  }

  private async onTurnDone(s: LiveLike, now: number): Promise<void> {
    let ship = ensureShip(s.info);
    if (ship.prs.length > 0) ship = await refreshShipPrs(ship, now);
    // A turn's end checks the git state again, so a warning from before a push or a merge does not linger.
    if (ship.unshipped) {
      ship = { ...ship, unshipped: await gitUnshipped(ship.unshipped.dir) };
    }
    if (hasOpenPr(ship)) {
      const pr = ship.prs.find((p) => p.state === 'open');
      const note = pr
        ? `PR ${pr.repo}#${pr.number} not merged yet${pr.mergeable === 'conflict' ? ': conflict' : ''}.`
        : 'PR not merged yet.';
      this.hooks.record(s.info.id, eventLine({ k: 'notice', level: 'info', text: note }, now));
      ship = { ...ship, turnUnmergedAt: now };
      s.shipTurnNotice = true;
    }
    this.hooks.setShip(s.info.id, mergeShip(s.info.ship, ship));
  }

  queueGitCheck(sessionId: string, dir: string): void {
    this.pendingGit.add(`${sessionId}:${dir}`);
  }
}
