import { taskStatus, type TaskItem } from '@relay/shared';

type Json = Record<string, unknown>;
const rec = (v: unknown): Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {};
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

const MAX_ITEMS = 50;

/**
 * Claude Code's task checklist, from its hidden tools: `TodoWrite` sends the whole list each time; the newer
 * `TaskCreate` / `TaskUpdate` build it one item at a time (ids are numbered from 1, the result names the real one).
 * `onToolUse` / `onToolResult` give the list to emit, or null when nothing changed.
 */
export class ClaudeTasks {
  private readonly items = new Map<string, TaskItem>();
  /** TaskCreate calls waiting for their result: tool_use id → provisional task id. */
  private readonly creating = new Map<string, string>();
  private next = 1;

  onToolUse(id: string, name: string, input: Json): TaskItem[] | null {
    if (name === 'TodoWrite') return this.todoWrite(input);
    if (name === 'TaskCreate') return this.create(id, input);
    if (name === 'TaskUpdate') return this.update(input);
    return null;
  }

  /** A TaskCreate result names the id Claude gave the task ("Task #3 created…"); later updates use it. */
  onToolResult(id: string, text: string): void {
    const temp = this.creating.get(id);
    if (temp === undefined) return;
    this.creating.delete(id);
    const real = /#(\d+)/.exec(text)?.[1];
    if (!real || real === temp || this.items.has(real)) return;
    const item = this.items.get(temp);
    if (!item) return;
    // Keep the order: rebuild the map with the item under its real id.
    const entries = [...this.items.entries()].map(([k, v]) =>
      k === temp ? ([real, item] as const) : ([k, v] as const),
    );
    this.items.clear();
    for (const [k, v] of entries) this.items.set(k, v);
    this.next = Math.max(this.next, Number(real) + 1);
  }

  private todoWrite(input: Json): TaskItem[] {
    const list = Array.isArray(input.todos) ? input.todos : [];
    this.items.clear();
    this.creating.clear();
    this.next = 1;
    for (const raw of list.slice(0, MAX_ITEMS)) {
      const t = rec(raw);
      const text = str(t.content) ?? str(t.activeForm);
      if (!text) continue;
      this.items.set(String(this.next++), {
        text: text.slice(0, 500),
        status: taskStatus(str(t.status)),
      });
    }
    return this.list();
  }

  private create(toolId: string, input: Json): TaskItem[] | null {
    const text = str(input.subject) ?? str(input.description);
    if (!text || this.items.size >= MAX_ITEMS) return null;
    const id = String(this.next++);
    this.items.set(id, { text: text.slice(0, 500), status: 'pending' });
    this.creating.set(toolId, id);
    return this.list();
  }

  private update(input: Json): TaskItem[] | null {
    const id =
      str(input.taskId) ?? (typeof input.taskId === 'number' ? String(input.taskId) : null);
    if (!id) return null;
    const item = this.items.get(id);
    if (!item) return null;
    const status = str(input.status);
    if (status === 'deleted') {
      this.items.delete(id);
      return this.list();
    }
    const subject = str(input.subject);
    this.items.set(id, {
      text: subject ? subject.slice(0, 500) : item.text,
      status: status ? taskStatus(status) : item.status,
    });
    return this.list();
  }

  private list(): TaskItem[] {
    return [...this.items.values()];
  }
}
