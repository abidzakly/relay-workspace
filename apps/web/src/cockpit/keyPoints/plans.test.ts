import type { ConversationEvent } from '@relay/shared';
import { describe, expect, it } from 'vitest';
import { EMPTY_DOC, foldEvent } from '@/lib/conversation';
import { turnsOf } from './keyPointsApi';
import { planTitle, plansOf } from './plans';

const items = (events: ConversationEvent[]) => events.reduce(foldEvent, EMPTY_DOC).items;

const user = (text: string): ConversationEvent => ({ k: 'user', text });
const reply = (text: string): ConversationEvent => ({ k: 'text', text });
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
const question = (id: string, q: string, labels: string[]): ConversationEvent => ({
  k: 'ask',
  id,
  ask: 'question',
  tool: 'AskUserQuestion',
  summary: q,
  detail: null,
  plan: null,
  questions: [
    {
      question: q,
      multiSelect: false,
      options: labels.map((label) => ({ label, description: null })),
    },
  ],
  canRemember: false,
});
type Outcome = Extract<ConversationEvent, { k: 'ask_done' }>['outcome'];
const done = (
  id: string,
  outcome: Outcome,
  answers?: Record<string, string>,
): ConversationEvent => ({
  k: 'ask_done',
  id,
  outcome,
  ...(answers ? { answers } : {}),
});

describe('planTitle', () => {
  it('takes the first heading without markup', () => {
    expect(planTitle('intro\n\n# Key points: **plans**.\n\nbody')).toBe('Key points: plans');
  });
  it('falls back to the first line', () => {
    expect(planTitle('\n- Do the thing\nmore')).toBe('Do the thing');
  });
});

describe('plansOf', () => {
  it('keeps revisions in one plan until it is approved, with the answers given before it', () => {
    const out = plansOf(
      items([
        user('build it'),
        question('q1', 'Q1 - Where?', ['Here', 'There']),
        done('q1', 'answered', { 'Q1 - Where?': 'Here' }),
        plan('p1', '# Plan A\nv1'),
        done('p1', 'revised'),
        user('change X'),
        plan('p2', '# Plan A\nv2'),
        done('p2', 'rejected'),
        user('again'),
        plan('p3', '# Plan A final\nv3'),
        done('p3', 'approved'),
      ]),
    );
    expect(out).toHaveLength(1);
    const p = out[0]!;
    expect(p).toMatchObject({
      id: 'p1',
      title: 'Plan A final',
      status: 'approved',
      turnFrom: 1,
      turnTo: 3,
      text: '# Plan A final\nv3',
      decisions: [{ question: 'Q1 - Where?', answer: 'Here' }],
    });
    expect(p.versions.map((v) => [v.askId, v.status, v.turn])).toEqual([
      ['p1', 'revised', 1],
      ['p2', 'rejected', 2],
    ]);
  });

  it('starts a new plan after an approved one and keeps the waiting draft', () => {
    const out = plansOf(
      items([
        user('one'),
        plan('a', '# First'),
        done('a', 'approved'),
        reply('done'),
        user('two'),
        question('q', 'Pick?', ['Yes', 'No']),
        done('q', 'answered', { 'Pick?': 'No' }),
        plan('b', '# Second'),
      ]),
    );
    expect(out.map((p) => [p.id, p.status, p.turnFrom])).toEqual([
      ['a', 'approved', 1],
      ['b', 'draft', 2],
    ]);
    expect(out[0]!.decisions).toEqual([]);
    expect(out[1]!.decisions).toEqual([{ question: 'Pick?', answer: 'No' }]);
  });

  it('marks a dropped plan cancelled', () => {
    const out = plansOf(items([user('x'), plan('a', '# A'), done('a', 'cancelled')]));
    expect(out[0]!.status).toBe('cancelled');
  });

  it('has none without a plan', () => {
    expect(plansOf(items([user('hi'), reply('hello')]))).toEqual([]);
  });
});

describe('turnsOf', () => {
  it('adds answered questions and proposed plans to the turn', () => {
    const turns = turnsOf(
      items([
        user('build it'),
        question('q1', 'Q1 - Where?', ['Here', 'There']),
        done('q1', 'answered', { 'Q1 - Where?': 'Here' }),
        plan('p1', '# Plan A'),
        done('p1', 'approved'),
      ]),
    );
    expect(turns).toHaveLength(1);
    expect(turns[0]!.reply).toContain('Questions answered by the developer:');
    expect(turns[0]!.reply).toContain('Answer: 1. Here');
    expect(turns[0]!.reply).toContain('Plan proposed: Plan A (approved)');
  });
});
