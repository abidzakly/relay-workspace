import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentKind, ConversationEvent } from '@relay/shared';
import { tail } from './agentUsage';

/**
 * How full an agent's context window is. Claude and Codex report the tokens of each turn; the other engines report
 * nothing readable, so their fill is estimated from the conversation's text (about 4 characters a token).
 */

type Json = Record<string, unknown>;
const rec = (v: unknown): Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {};
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

const DEFAULT_WINDOW: Record<AgentKind, number> = {
  claude: 200_000,
  codex: 272_000,
  cursor: 200_000,
  antigravity: 1_000_000,
};

/** The window a model has when the agent does not say: `[1m]` Claude models get a million tokens. */
export function contextWindowFor(kind: AgentKind, model: string | null | undefined): number {
  if (model && /\[1m\]|-1m\b/i.test(model)) return 1_000_000;
  if (kind === 'codex' && model && /mini/i.test(model)) return 200_000;
  return DEFAULT_WINDOW[kind] ?? 200_000;
}

/**
 * The tokens in context after one Claude API call (`message.usage`): every input token, cached or not, plus the
 * reply. Null when the message carries no usage. Pure; exported for tests.
 */
export function claudeContextTokens(usage: unknown): number | null {
  const u = rec(usage);
  const total =
    num(u.input_tokens) +
    num(u.cache_read_input_tokens) +
    num(u.cache_creation_input_tokens) +
    num(u.output_tokens);
  return total > 0 ? total : null;
}

/** The window Claude's `result` reports for the main model (`modelUsage[*].contextWindow`), the largest one. */
export function claudeResultWindow(result: unknown): number | null {
  const usage = rec(rec(result).modelUsage);
  let best = 0;
  for (const m of Object.values(usage)) best = Math.max(best, num(rec(m).contextWindow));
  return best > 0 ? best : null;
}

/**
 * The context a Codex thread holds now: the last `token_count` event in its session log
 * (`info.last_token_usage`, the latest API call, and `info.model_context_window`). Pure; exported for tests.
 */
export function parseCodexContext(text: string): { used: number; window: number | null } | null {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.includes('"token_count"') || !line.includes('last_token_usage')) continue;
    let info: Json;
    try {
      info = rec(rec(rec(JSON.parse(line)).payload).info);
    } catch {
      continue;
    }
    const last = rec(info.last_token_usage);
    const used = num(last.total_tokens) || num(last.input_tokens) + num(last.output_tokens);
    if (used <= 0) continue;
    const window = num(info.model_context_window);
    return { used, window: window > 0 ? window : null };
  }
  return null;
}

const numericDirs = (dir: string): string[] => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d+$/.test(d.name))
      .map((d) => d.name)
      .sort()
      .reverse();
  } catch {
    return [];
  }
};

/** The session log of a Codex thread (`sessions/YYYY/MM/DD/rollout-…-<id>.jsonl`), newest days first. */
export function codexThreadLog(codexHome: string, threadId: string): string | null {
  const root = join(codexHome, 'sessions');
  for (const y of numericDirs(root)) {
    for (const m of numericDirs(join(root, y))) {
      for (const d of numericDirs(join(root, y, m))) {
        const dir = join(root, y, m, d);
        try {
          const hit = readdirSync(dir).find(
            (n) => n.startsWith('rollout-') && n.endsWith(`${threadId}.jsonl`),
          );
          if (hit) return join(dir, hit);
        } catch {
          /* unreadable day */
        }
      }
    }
  }
  return null;
}

/** The context of a Codex thread from its session log, or null when the log has no token counts (yet). */
export function codexThreadContext(
  codexHome: string,
  threadId: string,
): { used: number; window: number | null } | null {
  const log = codexThreadLog(codexHome, threadId);
  if (!log) return null;
  try {
    return parseCodexContext(tail(log));
  } catch {
    return null;
  }
}

/** The events of a session's log text (one JSON per line); other lines are skipped. */
export function parseEventLines(text: string): ConversationEvent[] {
  const out: ConversationEvent[] = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('{')) continue;
    try {
      out.push(JSON.parse(line) as ConversationEvent);
    } catch {
      /* a cut-off line */
    }
  }
  return out;
}

/** An estimate from the text of a conversation's events, for engines that report no tokens. */
export function estimateContextTokens(events: readonly ConversationEvent[]): number {
  let chars = 0;
  for (const e of events) {
    if (e.k === 'user' || e.k === 'text' || e.k === 'text_delta') chars += e.text.length;
    else if (e.k === 'tool_done') chars += e.output?.length ?? 0;
    else if (e.k === 'tool') chars += e.summary.length;
    else if (e.k === 'handoff') chars += e.brief?.length ?? 0;
  }
  // A system prompt and tool definitions sit in every context before the first message.
  return Math.round(chars / 4) + 12_000;
}

export type ContextEvent = Extract<ConversationEvent, { k: 'context' }>;

export function contextEvent(used: number, window: number, estimated: boolean): ContextEvent {
  return { k: 'context', used: Math.round(used), window: Math.round(window), estimated };
}
