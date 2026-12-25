import { z } from 'zod';
import type { ConversationEvent, SessionTasks } from './cockpit';

/**
 * An agent's task checklist, for agents with no todo tool Relay can read (Cursor, Antigravity, and Codex when it sends
 * no `todo_list`). The agent ends a reply with one fenced block (` ```relay-tasks `) that holds the whole list; Relay
 * hides it from the chat and shows the progress in the sidebar and the chat header. The prompt and the parser share
 * this file so they can't drift apart.
 */

export const RELAY_TASKS_FENCE = 'relay-tasks';

export type TaskItem = Extract<ConversationEvent, { k: 'tasks' }>['items'][number];
export type TaskStatus = TaskItem['status'];

const FENCE_RE = new RegExp('```' + RELAY_TASKS_FENCE + '[^\\n]*\\n([\\s\\S]*?)\\n?```', 'g');
const OPEN_RE = new RegExp('```' + RELAY_TASKS_FENCE + '[^\\n]*(\\n[\\s\\S]*)?$');
const LINE_RE = /^\s*[-*]\s*\[( |x|X|~|>|-)\]\s+(.+?)\s*$/;

const ItemSchema = z.object({
  text: z.string().trim().min(1).max(500),
  status: z.string().optional(),
  done: z.boolean().optional(),
  completed: z.boolean().optional(),
});

const MAX_ITEMS = 50;

/** A status word from any agent's vocabulary. Unknown words read as pending. Pure. */
export function taskStatus(raw: string | undefined | null): TaskStatus {
  // Also Cursor's enum names (`TODO_STATUS_IN_PROGRESS`).
  const s = (raw ?? '')
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/^(?:todo_)?status_/, '');
  if (s === 'done' || s === 'completed' || s === 'complete' || s === 'finished') return 'done';
  if (
    s === 'in_progress' ||
    s === 'active' ||
    s === 'doing' ||
    s === 'running' ||
    s === 'current'
  ) {
    return 'in_progress';
  }
  return 'pending';
}

function fromJson(raw: unknown): TaskItem[] | null {
  const list: unknown[] | null = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { tasks?: unknown } | null)?.tasks)
      ? (raw as { tasks: unknown[] }).tasks
      : null;
  if (!list) return null;
  const items: TaskItem[] = [];
  for (const entry of list.slice(0, MAX_ITEMS)) {
    const r = ItemSchema.safeParse(typeof entry === 'string' ? { text: entry } : entry);
    if (!r.success) continue;
    const done = r.data.done === true || r.data.completed === true;
    items.push({ text: r.data.text, status: done ? 'done' : taskStatus(r.data.status) });
  }
  return items;
}

function fromLines(body: string): TaskItem[] {
  const items: TaskItem[] = [];
  for (const line of body.split('\n')) {
    const m = LINE_RE.exec(line);
    if (!m || items.length >= MAX_ITEMS) continue;
    const mark = m[1]!.toLowerCase();
    items.push({
      text: m[2]!.slice(0, 500),
      status: mark === 'x' ? 'done' : mark === ' ' ? 'pending' : 'in_progress',
    });
  }
  return items;
}

/**
 * The checklist in an agent answer (from its last complete ` ```relay-tasks ` block) and the answer without any such
 * block, for display. A block still being written is hidden and gives no list. Takes `{"tasks": [...]}`, a bare list,
 * or `- [x] text` lines (`[~]` / `[>]` = in progress). `tasks` is null when there is no usable block.
 */
export function parseRelayTasks(markdown: string): { tasks: TaskItem[] | null; rest: string } {
  if (!markdown.includes('```' + RELAY_TASKS_FENCE)) return { tasks: null, rest: markdown };
  const blocks = [...markdown.matchAll(FENCE_RE)];
  const rest = markdown.replace(FENCE_RE, '').replace(OPEN_RE, '').trimEnd();
  const last = blocks.at(-1);
  if (!last) return { tasks: null, rest };
  const body = last[1]!;
  let items: TaskItem[] | null;
  try {
    items = fromJson(JSON.parse(body));
  } catch {
    items = null;
  }
  if (items === null) items = fromLines(body);
  return { tasks: items.length > 0 ? items : null, rest };
}

/** The counts a session row shows. Null for an empty list. Pure. */
export function summarizeTasks(items: readonly TaskItem[]): SessionTasks | null {
  if (items.length === 0) return null;
  const done = items.filter((i) => i.status === 'done').length;
  const current =
    items.find((i) => i.status === 'in_progress')?.text ??
    items.find((i) => i.status === 'pending')?.text ??
    null;
  return { done, total: items.length, current: current?.slice(0, 200) ?? null };
}

/** The standing note for agents that keep their checklist in a block. */
export function relayTasksInstruction(): string {
  return `Task checklist (Relay): when the work takes 3 or more steps, or right after a plan is approved, keep a checklist. End each reply that changes it with exactly one fenced block tagged \`${RELAY_TASKS_FENCE}\` holding the whole list, each item with status "pending", "in_progress" or "done". Relay hides the block and shows the progress to the user. Skip it for quick questions and answers. Use valid JSON:
\`\`\`${RELAY_TASKS_FENCE}
{"tasks": [
  {"text": "<step>", "status": "done"},
  {"text": "<step>", "status": "in_progress"},
  {"text": "<step>", "status": "pending"}
]}
\`\`\``;
}
