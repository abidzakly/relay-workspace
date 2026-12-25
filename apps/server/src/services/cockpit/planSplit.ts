import { grillOf, type ConversationEvent } from '@relay/shared';
import { parseEventLines } from './contextWindow';

/**
 * The brief a session starts with when the work moves on from another one: an approved plan that runs in a fresh
 * session (`plan`), or a full context that continues in one (`fresh`). Built from the old session's event log.
 */

const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n)}…` : t);

type Ask = Extract<ConversationEvent, { k: 'ask' }>;

/** The plan waiting for approval: `askId`, else the last plan nobody answered yet. Pure; exported for tests. */
export function pendingPlan(events: readonly ConversationEvent[], askId?: string): Ask | null {
  const closed = new Set<string>();
  for (const e of events) if (e.k === 'ask_done') closed.add(e.id);
  const plans = events.filter((e): e is Ask => e.k === 'ask' && e.ask === 'plan' && !!e.plan);
  if (askId) return plans.find((p) => p.id === askId && !closed.has(p.id)) ?? null;
  return plans.filter((p) => !closed.has(p.id)).at(-1) ?? null;
}

/** The questions the agent asked and what the user picked, in order. */
export function decisions(events: readonly ConversationEvent[]): string[] {
  const answers = new Map<string, Record<string, string>>();
  for (const e of events) if (e.k === 'ask_done' && e.answers) answers.set(e.id, e.answers);
  const out: string[] = [];
  for (const e of events) {
    if (e.k !== 'ask' || e.ask !== 'question') continue;
    const picked = answers.get(e.id);
    if (!picked) continue;
    for (const q of e.questions) {
      const a = picked[q.question];
      if (a) out.push(`- ${clip(q.question, 600)}\n  → ${clip(a, 600)}`);
    }
  }
  return out;
}

/** The first thing the user asked, without the grill rules in front of it. */
function goalOf(events: readonly ConversationEvent[]): string | null {
  const first = events.find((e) => e.k === 'user');
  return first?.k === 'user' ? grillOf(first.text).text : null;
}

/** The last exchanges, user and agent, for a session that continues without a plan. */
function recentExchanges(events: readonly ConversationEvent[], max = 8): string[] {
  const turns: string[] = [];
  let agent = '';
  const flush = () => {
    if (agent.trim()) turns.push(`Agent: ${clip(agent.trim(), 1500)}`);
    agent = '';
  };
  for (const e of events) {
    if (e.k === 'user') {
      flush();
      turns.push(`User: ${clip(grillOf(e.text).text, 1500)}`);
    } else if (e.k === 'text' || e.k === 'text_delta') {
      agent += e.k === 'text' && agent ? `\n${e.text}` : e.text;
    } else if (e.k === 'turn') flush();
  }
  flush();
  return turns.slice(-max);
}

export interface SplitBrief {
  brief: string;
  /** `plan` only: the approved plan. */
  plan: string | null;
}

/**
 * The brief for the new session, or null when a `plan` split finds no plan waiting. `log`: the old session's event
 * log (one JSON per line). Pure; exported for tests.
 */
export function splitBrief(
  log: string,
  reason: 'plan' | 'fresh',
  oldTitle: string,
  askId?: string,
): SplitBrief | null {
  const events = parseEventLines(log);
  const goal = goalOf(events);
  const decided = decisions(events);
  const goalPart = goal
    ? `\nThe task, as the user first gave it:\n"""\n${clip(goal, 6000)}\n"""`
    : '';
  const decidedPart =
    decided.length > 0
      ? `\nDecisions the user made while planning:\n${decided.slice(-40).join('\n')}`
      : '';
  if (reason === 'plan') {
    const ask = pendingPlan(events, askId);
    if (!ask?.plan) return null;
    return {
      plan: ask.plan,
      brief: [
        `[Relay] The user approved this plan in the session "${oldTitle}" and asked to run it here, in a fresh session, so the planning conversation does not fill your context.`,
        'Carry out the plan now. Check the working tree first (`git status`); do not redo finished work, and do not ask again about what the decisions below settled.',
        goalPart,
        decidedPart,
        `\nThe approved plan:\n"""\n${ask.plan}\n"""`,
      ]
        .filter(Boolean)
        .join('\n'),
    };
  }
  const recent = recentExchanges(events);
  return {
    plan: null,
    brief: [
      `[Relay] You continue the session "${oldTitle}" in a fresh session: its context was nearly full.`,
      'Pick up where it left off. Check the working tree first (`git status`, `git diff`) to see what is already done; do not redo or revert finished work.',
      goalPart,
      decidedPart,
      recent.length > 0 ? `\nThe latest exchanges:\n${recent.join('\n\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  };
}
