import { randomUUID } from 'node:crypto';
import {
  ActionQueueViewSchema,
  isRiskyCommand,
  type ActionQueueView,
  type QueueHold,
  type QueuedAction,
} from '@relay/shared';
import { z } from 'zod';

/** Settings row (`state.<name>`) that keeps the queues across restarts. */
export const ACTION_QUEUES_STATE = 'cockpit.actionQueues';
const MAX_ITEMS = 20;
const OUTPUT_TAIL = 4_000;

const StoredSchema = z.record(z.string(), ActionQueueViewSchema);
const EMPTY: ActionQueueView = { items: [], held: null, last: null };

/**
 * Suggested actions (replies, commands) clicked while the agent works, per session. They run when its turn ends
 * (`SessionService.flushActions`). Kept in a settings row, so a reload or a closed tab keeps them: no migration.
 */
export class ActionQueues {
  private queues: Record<string, ActionQueueView>;

  constructor(
    private readonly state: {
      load: () => unknown;
      save: (value: Record<string, ActionQueueView> | undefined) => void;
    },
    private readonly now: () => number = Date.now,
  ) {
    const parsed = StoredSchema.safeParse(state.load() ?? {});
    this.queues = parsed.success ? parsed.data : {};
  }

  get(sessionId: string): ActionQueueView {
    return this.queues[sessionId] ?? EMPTY;
  }

  /** Shown on the session only when there is something to show. */
  view(sessionId: string): ActionQueueView | undefined {
    const q = this.queues[sessionId];
    return q && (q.items.length > 0 || q.last) ? q : undefined;
  }

  add(
    sessionId: string,
    a: { kind: 'reply' | 'run'; label: string; body: string; mode?: 'acceptEdits' | undefined },
  ): QueuedAction {
    const q = this.get(sessionId);
    if (q.items.length >= MAX_ITEMS) throw new Error('queue_full');
    const item: QueuedAction = {
      id: randomUUID(),
      kind: a.kind,
      label: a.label,
      body: a.body,
      risky: a.kind === 'run' && isRiskyCommand(a.body),
      at: this.now(),
      ...(a.kind === 'reply' && a.mode ? { mode: a.mode } : {}),
    };
    this.put(sessionId, { ...q, items: [...q.items, item] });
    return item;
  }

  remove(sessionId: string, itemId: string): void {
    const q = this.get(sessionId);
    const items = q.items.filter((i) => i.id !== itemId);
    this.put(sessionId, { ...q, items, held: items.length ? q.held : null });
  }

  /** Takes the first item off the queue. */
  shift(sessionId: string): QueuedAction | undefined {
    const q = this.get(sessionId);
    const [first, ...items] = q.items;
    if (first) this.put(sessionId, { ...q, items });
    return first;
  }

  hold(sessionId: string, held: QueueHold | null): void {
    const q = this.get(sessionId);
    this.put(sessionId, { ...q, held: q.items.length ? held : null });
  }

  ran(sessionId: string, command: string, exitCode: number | null, output: string): void {
    const q = this.get(sessionId);
    this.put(sessionId, {
      ...q,
      last: { command, exitCode, output: output.trim().slice(-OUTPUT_TAIL), at: this.now() },
    });
  }

  clearLast(sessionId: string): void {
    const q = this.get(sessionId);
    this.put(sessionId, { ...q, last: null });
  }

  /** Drops queues of sessions the host no longer has. */
  prune(sessionIds: ReadonlySet<string>): void {
    const kept = Object.entries(this.queues).filter(([id]) => sessionIds.has(id));
    if (kept.length === Object.keys(this.queues).length) return;
    this.queues = Object.fromEntries(kept);
    this.save();
  }

  private put(sessionId: string, q: ActionQueueView): void {
    const next = { ...this.queues };
    if (q.items.length === 0 && !q.last) delete next[sessionId];
    else next[sessionId] = q;
    this.queues = next;
    this.save();
  }

  private save(): void {
    this.state.save(Object.keys(this.queues).length > 0 ? this.queues : undefined);
  }
}

/**
 * What the queue does next when the agent waits. `confirmed`: the user pressed "Run queued" (or confirmed the risky
 * command at the head), which passes the question / failed holds and lets the head run even when risky. `first`: no
 * item ran yet in this flush (the turn-end holds apply only before anything runs). Pure.
 */
export function flushStep(
  q: ActionQueueView,
  ctx: {
    asking: boolean;
    outcome: 'done' | 'stopped' | 'failed' | null;
    confirmed: boolean;
    first: boolean;
  },
): { hold: QueueHold } | { item: QueuedAction } | null {
  const head = q.items[0];
  if (!head) return null;
  if (ctx.first && !ctx.confirmed) {
    // A hold stays until the user decides: it is not lifted by a later turn's end.
    if (q.held) return { hold: q.held };
    if (ctx.asking) return { hold: 'question' };
    if (ctx.outcome === 'failed' || ctx.outcome === 'stopped') return { hold: 'failed' };
  }
  if (head.risky && !(ctx.confirmed && ctx.first)) return { hold: 'risky' };
  return { item: head };
}

/** The outcome of the last turn in a session's event log (JSON lines), null when there is none. */
export function lastTurnOutcome(log: string): 'done' | 'stopped' | 'failed' | null {
  const lines = log.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.includes('"k":"turn"')) continue;
    try {
      const e = JSON.parse(line) as { k?: string; outcome?: string };
      if (
        e.k === 'turn' &&
        (e.outcome === 'done' || e.outcome === 'stopped' || e.outcome === 'failed')
      ) {
        return e.outcome;
      }
    } catch {
      /* a partial line */
    }
  }
  return null;
}
