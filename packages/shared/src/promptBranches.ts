import type { AgentKind } from './ai';
import type { ConversationEvent } from './cockpit';

/**
 * Prompt versions of a conversation. The event log stays append-only: an edit or a switch is one `branch` event, and
 * this folds the log into a tree (each prompt a turn, each turn its versions, each version the turns after it). The
 * server and the web read the same tree, so what the page shows is what the agent continues.
 */

export interface TurnCheckpoint {
  n: number;
  head: string | null;
}

export interface BranchVersion {
  /** The version's own events: its prompt first (none for the root), then the replies. */
  events: ConversationEvent[];
  /** The checkpoint taken before its prompt. */
  start: TurnCheckpoint | null;
  /** The working copy as it was left, when the user moved to another version. */
  end: TurnCheckpoint | null;
  /** The agent thread id it last reported, with the agent. */
  thread: { kind: AgentKind; id: string } | null;
  next: BranchTurn | null;
}

export interface BranchTurn {
  versions: BranchVersion[];
  /** Index into `versions` of the one shown. */
  active: number;
}

export interface BranchTree {
  /** Events before the first prompt. */
  root: BranchVersion;
  /** The version new events go to: the end of the path shown. */
  tail: BranchVersion;
  /** Any `branch` event at all: without one the path is simply the whole log. */
  branched: boolean;
  /** Any `thread` event at all (older logs have none: the session's one resume id is the thread). */
  threads: boolean;
  /** The last change was a switch, and no prompt has been sent since. */
  afterSwitch: boolean;
}

const emptyVersion = (): BranchVersion => ({
  events: [],
  start: null,
  end: null,
  thread: null,
  next: null,
});

/** The turn at `turn` (1-based) on the path shown, or null. */
export function turnAt(tree: BranchTree, turn: number): BranchTurn | null {
  let v: BranchVersion = tree.root;
  for (let i = 1; v.next; i++) {
    if (i === turn) return v.next;
    v = v.next.versions[v.next.active]!;
  }
  return null;
}

/** The last version on the path from `v` down its shown versions. */
function tailOf(v: BranchVersion): BranchVersion {
  let cur = v;
  while (cur.next) cur = cur.next.versions[cur.next.active]!;
  return cur;
}

/** Folds a conversation's events into its prompt versions. Pure. */
export function buildBranches(events: readonly ConversationEvent[]): BranchTree {
  const root = emptyVersion();
  const tree: BranchTree = {
    root,
    tail: root,
    branched: false,
    threads: false,
    afterSwitch: false,
  };
  // A new version made by an edit, waiting for its prompt.
  let fresh: BranchVersion | null = null;
  let pendingStart: TurnCheckpoint | null = null;
  for (const e of events) {
    switch (e.k) {
      case 'branch': {
        tree.branched = true;
        const t = turnAt(tree, e.turn);
        if (!t) break;
        if (e.version > t.versions.length) {
          const v = emptyVersion();
          t.versions.push(v);
          t.active = t.versions.length - 1;
          tree.tail = v;
          fresh = v;
          tree.afterSwitch = false;
        } else {
          t.active = Math.max(0, e.version - 1);
          tree.tail = tailOf(t.versions[t.active]!);
          fresh = null;
          tree.afterSwitch = true;
        }
        break;
      }
      case 'checkpoint': {
        const cp = { n: e.n, head: e.head };
        if (e.end) tree.tail.end = cp;
        else pendingStart = cp;
        break;
      }
      case 'thread':
        tree.threads = true;
        tree.tail.thread = { kind: e.kind, id: e.id };
        break;
      case 'user': {
        let v: BranchVersion;
        if (fresh) {
          v = fresh;
          fresh = null;
        } else {
          v = emptyVersion();
          tree.tail.next = { versions: [v], active: 0 };
        }
        v.events.push(e);
        v.start = pendingStart;
        pendingStart = null;
        tree.tail = v;
        tree.afterSwitch = false;
        break;
      }
      default:
        tree.tail.events.push(e);
    }
  }
  return tree;
}

/** One prompt on the path shown: which of its versions, the checkpoint before it, and how the shown one was left. */
export interface PathTurn {
  version: number;
  of: number;
  start: TurnCheckpoint | null;
}

/** The events of the path shown, in order, and each prompt's version. */
export function activePath(tree: BranchTree): { events: ConversationEvent[]; turns: PathTurn[] } {
  const events: ConversationEvent[] = [...tree.root.events];
  const turns: PathTurn[] = [];
  let v = tree.root;
  while (v.next) {
    const t = v.next;
    v = t.versions[t.active]!;
    turns.push({ version: t.active + 1, of: t.versions.length, start: v.start });
    events.push(...v.events);
  }
  return { events, turns };
}

/**
 * What the agent knew before the prompt at `turn`: the events before it on the path shown, the last thread reported
 * there, and (Claude) the last assistant message, where a fork resumes from.
 */
export function contextBefore(
  tree: BranchTree,
  turn: number,
): {
  events: ConversationEvent[];
  thread: { kind: AgentKind; id: string } | null;
  msg: string | null;
} {
  const events: ConversationEvent[] = [...tree.root.events];
  let thread = tree.root.thread;
  let v = tree.root;
  for (let i = 1; v.next && i < turn; i++) {
    v = v.next.versions[v.next.active]!;
    events.push(...v.events);
    if (v.thread) thread = v.thread;
  }
  let msg: string | null = null;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.k === 'turn' && e.msg) {
      msg = e.msg;
      break;
    }
  }
  return { events, thread, msg };
}

/** The thread to continue at the end of the path shown: the last one reported along it. */
export function pathThread(tree: BranchTree): { kind: AgentKind; id: string } | null {
  let thread = tree.root.thread;
  let v = tree.root;
  while (v.next) {
    v = v.next.versions[v.next.active]!;
    if (v.thread) thread = v.thread;
  }
  return thread;
}

/** The text a prompt carries before what the user wrote when an edit started a fresh thread (`[Relay edit] …`). */
export const EDIT_BRIEF_MARK = '[Relay edit]';
const BRIEF_SEPARATOR = '\n\n---\n\n';

/** A prompt without the brief an edit put in front of it: what the user wrote. */
export function withoutEditBrief(text: string): string {
  if (!text.startsWith(EDIT_BRIEF_MARK)) return text;
  const at = text.indexOf(BRIEF_SEPARATOR);
  return at < 0 ? text : text.slice(at + BRIEF_SEPARATOR.length);
}
