import { describe, expect, it } from 'vitest';
import type { ConversationEvent } from '@relay/shared';
import { pendingPlan, splitBrief } from './planSplit';

const log = (events: ConversationEvent[]) => events.map((e) => JSON.stringify(e)).join('\n') + '\n';

const plan = (id: string, text: string): ConversationEvent => ({
  k: 'ask',
  id,
  ask: 'plan',
  tool: 'ExitPlanMode',
  summary: 'The plan is ready for your review',
  detail: null,
  plan: text,
  questions: [],
  canRemember: false,
});

const events: ConversationEvent[] = [
  { k: 'user', text: 'Add a dark mode toggle' },
  {
    k: 'ask',
    id: 'q1',
    ask: 'question',
    tool: 'AskUserQuestion',
    summary: 'The agent has a question',
    detail: null,
    plan: null,
    questions: [
      {
        question: 'Where should the toggle live?',
        multiSelect: false,
        options: [{ label: 'Header', description: null }],
      },
    ],
    canRemember: false,
  },
  {
    k: 'ask_done',
    id: 'q1',
    outcome: 'answered',
    answers: { 'Where should the toggle live?': 'Header' },
  },
  plan('p1', 'Old plan'),
  { k: 'ask_done', id: 'p1', outcome: 'revised' },
  plan('p2', '1. Add the toggle to the header'),
];

describe('pendingPlan', () => {
  it('finds the last plan nobody answered, or the one asked for', () => {
    expect(pendingPlan(events)?.id).toBe('p2');
    expect(pendingPlan(events, 'p2')?.id).toBe('p2');
    expect(pendingPlan(events, 'p1')).toBeNull();
  });
});

describe('splitBrief', () => {
  it('carries the goal, the decisions and the approved plan', () => {
    const b = splitBrief(log(events), 'plan', 'Dark mode')!;
    expect(b.plan).toBe('1. Add the toggle to the header');
    expect(b.brief).toContain('Add a dark mode toggle');
    expect(b.brief).toContain('Where should the toggle live?\n  → Header');
    expect(b.brief).toContain('1. Add the toggle to the header');
    expect(b.brief).not.toContain('Old plan');
  });

  it('is null for a plan split without a plan waiting', () => {
    expect(splitBrief(log(events.slice(0, 3)), 'plan', 'x')).toBeNull();
  });

  it('continues a full context with the latest exchanges', () => {
    const b = splitBrief(
      log([
        { k: 'user', text: 'Fix the login bug' },
        { k: 'text', text: 'Found it in auth.ts' },
        { k: 'turn', outcome: 'done' },
      ]),
      'fresh',
      'Login',
    )!;
    expect(b.plan).toBeNull();
    expect(b.brief).toContain('Agent: Found it in auth.ts');
  });
});
