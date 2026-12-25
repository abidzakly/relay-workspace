import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import {
  type AccountRun,
  type AgentKind,
  askRoundsOf,
  type ConversationEvent,
  EDIT_BRIEF_MARK,
  formatAskRoundsCapped,
  type SessionAccountPlan,
  type SessionLadderStep,
  withoutEditBrief,
} from '@relay/shared';
import { accountEnv } from './accountHome';

/**
 * Helpers for moving an agent session to another account or agent mid-conversation.
 *
 * Same agent, other account: the CLI's own transcript is copied into the new account's login home, so `--resume`
 * continues the very same conversation there (Claude: `<config>/projects/<dir>/<id>.jsonl`; Codex:
 * `<CODEX_HOME>/sessions/YYYY/MM/DD/rollout-…-<id>.jsonl`). Cursor and Antigravity keep their chats in places Relay
 * cannot carry over reliably, so they, like a change of agent, start fresh with a brief of the work so far.
 */

function claudeDir(run: AccountRun | undefined): string {
  return accountEnv('claude', run).CLAUDE_CONFIG_DIR?.trim() || join(homedir(), '.claude');
}

function codexDir(run: AccountRun | undefined): string {
  return accountEnv('codex', run).CODEX_HOME?.trim() || join(homedir(), '.codex');
}

/** The first file under `root` (depth-limited) whose name passes `match`. */
function findFile(root: string, match: (name: string) => boolean, depth = 5): string | null {
  if (depth < 0 || !existsSync(root)) return null;
  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch {
    return null;
  }
  for (const name of entries) {
    const p = join(root, name);
    let dir: boolean;
    try {
      dir = statSync(p).isDirectory();
    } catch {
      continue;
    }
    if (!dir && match(name)) return p;
    if (dir) {
      const hit = findFile(p, match, depth - 1);
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * Copies a conversation's transcript from one account's login home to another's; true when the new account can
 * `--resume` it. Never overwrites a file already there.
 */
export function carryTranscript(
  kind: AgentKind,
  from: AccountRun | undefined,
  to: AccountRun | undefined,
  resumeId: string | undefined,
): boolean {
  if (!resumeId || !/^[A-Za-z0-9-]{6,128}$/.test(resumeId)) return false;
  let fromRoot: string;
  let toRoot: string;
  let match: (n: string) => boolean;
  if (kind === 'claude') {
    fromRoot = join(claudeDir(from), 'projects');
    toRoot = join(claudeDir(to), 'projects');
    match = (n) => n === `${resumeId}.jsonl`;
  } else if (kind === 'codex') {
    fromRoot = join(codexDir(from), 'sessions');
    toRoot = join(codexDir(to), 'sessions');
    match = (n) => n.startsWith('rollout-') && n.endsWith(`${resumeId}.jsonl`);
  } else {
    return false;
  }
  if (fromRoot === toRoot) return true;
  const src = findFile(fromRoot, match);
  if (!src) return false;
  const dest = join(toRoot, relative(fromRoot, src));
  try {
    if (!existsSync(dest)) {
      mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
      copyFileSync(src, dest);
    }
    return true;
  } catch {
    return false;
  }
}

const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n)}…` : t);

/** The exchanges and tool calls of an event log (ndjson): what a brief is built from. */
function exchangesOf(events: string): {
  turns: { who: 'user' | 'agent'; text: string }[];
  tools: string[];
} {
  const turns: { who: 'user' | 'agent'; text: string }[] = [];
  const tools: string[] = [];
  let agentText = '';
  const flush = () => {
    if (agentText.trim()) turns.push({ who: 'agent', text: agentText.trim() });
    agentText = '';
  };
  for (const line of events.split('\n')) {
    if (!line.startsWith('{')) continue;
    let e: { k?: string; text?: string; name?: string; summary?: string };
    try {
      e = JSON.parse(line) as typeof e;
    } catch {
      continue;
    }
    if (e.k === 'user' && e.text) {
      flush();
      turns.push({ who: 'user', text: withoutEditBrief(e.text) });
    } else if ((e.k === 'text' || e.k === 'text_delta') && e.text) {
      agentText += e.k === 'text' && agentText ? `\n${e.text}` : e.text;
    } else if (e.k === 'tool' && e.name) {
      tools.push(`${e.name}${e.summary ? `: ${clip(e.summary, 120)}` : ''}`);
    } else if (e.k === 'turn') {
      flush();
    }
  }
  flush();
  return { turns, tools };
}

/**
 * What a new agent is told when it takes over: the goal (the first message), the last exchanges, and the tools the
 * previous agent used. Built from the session's own event log.
 */
export function handoffBrief(
  events: string,
  fromLabel: string,
  reason: 'limit' | 'manual',
): string {
  const { turns, tools } = exchangesOf(events);
  const goal = turns.find((t) => t.who === 'user');
  const recent = turns.slice(-8);
  const answered = formatAskRoundsCapped(askRoundsOf(events), 12_000);
  const why =
    reason === 'limit'
      ? `${fromLabel} ran out of its usage limit in the middle of this work.`
      : `The user moved this session from ${fromLabel} to you.`;
  return [
    `[Relay handoff] You are taking over an ongoing coding session. ${why}`,
    'Pick up where it left off: first check the working tree (`git status`, `git diff`) to see what is already done, then continue. Do not redo or revert finished work.',
    goal ? `\nThe task, as the user first gave it:\n"""\n${clip(goal.text, 4000)}\n"""` : '',
    recent.length > 0
      ? `\nThe latest exchanges:\n${recent.map((t) => `${t.who === 'user' ? 'User' : 'Agent'}: ${clip(t.text, 1200)}`).join('\n\n')}`
      : '',
    answered
      ? `\nQuestions the user already answered (options numbered, picks marked [chosen]); do not ask them again:\n${answered}`
      : '',
    tools.length > 0
      ? `\nTools the previous agent used, latest last:\n- ${tools.slice(-15).join('\n- ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * What an agent is told when the user edited an earlier message (or went back to an earlier version of it) and its
 * own thread cannot go back there: the conversation up to that point. The user's message follows it.
 */
export function editBrief(events: readonly ConversationEvent[]): string {
  const { turns, tools } = exchangesOf(events.map((e) => JSON.stringify(e)).join('\n'));
  const goal = turns.find((t) => t.who === 'user');
  const recent = turns.slice(-12);
  return [
    `${EDIT_BRIEF_MARK} The user went back to an earlier point of this conversation and continues from there. What was said up to that point is below; anything said after it no longer counts. The working tree may not match it exactly: check \`git status\` before you rely on a file.`,
    goal ? `\nThe task, as the user first gave it:\n"""\n${clip(goal.text, 4000)}\n"""` : '',
    recent.length > 0
      ? `\nThe conversation up to that point:\n${recent.map((t) => `${t.who === 'user' ? 'User' : 'Agent'}: ${clip(t.text, 1200)}`).join('\n\n')}`
      : '',
    tools.length > 0
      ? `\nTools used up to that point, latest last:\n- ${tools.slice(-15).join('\n- ')}`
      : '',
    "\nThe user's message:",
  ]
    .filter(Boolean)
    .join('\n');
}

/** The rung after `current` in the ladder, skipping accounts already spent in this session. */
export function nextRung(
  plan: SessionAccountPlan,
  spent: ReadonlySet<string>,
): SessionLadderStep | null {
  const key = (s: SessionLadderStep) => s.account?.id ?? `${s.kind}:default`;
  const cur = key(plan.current);
  return plan.ladder.find((s) => key(s) !== cur && !spent.has(key(s))) ?? null;
}

export const rungKey = (s: SessionLadderStep): string => s.account?.id ?? `${s.kind}:default`;

/** A plan safe to keep on disk: API keys are left out (the server sends them again when it moves the session). */
export function planWithoutKeys(plan: SessionAccountPlan): SessionAccountPlan {
  const strip = (s: SessionLadderStep): SessionLadderStep =>
    s.account ? { ...s, account: { id: s.account.id, method: s.account.method } } : s;
  return { ...plan, current: strip(plan.current), ladder: plan.ladder.map(strip) };
}
