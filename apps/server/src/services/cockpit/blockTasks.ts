import { parseRelayTasks, type ConversationEvent, type TaskItem } from '@relay/shared';

/**
 * The task checklist of an agent that runs headless (Codex, Cursor, Antigravity). It comes from the agent's last
 * ` ```relay-tasks ` block in a turn, or from a native list (Codex's `todo_list` item). Once a native list arrived, blocks
 * are ignored for the rest of the session. A list is emitted only when it changed.
 *
 * The adapter feeds every event it emits to `see`, and native lists to `native`.
 */
export class BlockTasks {
  private text = '';
  private last: string | null = null;
  private hasNative = false;

  constructor(private readonly emit: (e: ConversationEvent) => void) {}

  see(e: ConversationEvent): void {
    if (e.k === 'user') {
      this.text = '';
      return;
    }
    if (e.k !== 'text' && e.k !== 'text_delta') return;
    this.text =
      e.k === 'text' ? `${this.text}${this.text ? '\n\n' : ''}${e.text}` : this.text + e.text;
    // A block is complete only once a closing fence arrives.
    if (this.hasNative || !e.text.includes('`')) return;
    const { tasks } = parseRelayTasks(this.text);
    if (tasks) this.push(tasks, 'block');
  }

  /** A list from the agent's own todo tool. */
  native(items: TaskItem[]): void {
    this.hasNative = true;
    this.push(items, 'todo');
  }

  private push(items: TaskItem[], source: 'todo' | 'block'): void {
    const key = JSON.stringify(items);
    if (key === this.last) return;
    this.last = key;
    this.emit({ k: 'tasks', items, source });
  }
}
