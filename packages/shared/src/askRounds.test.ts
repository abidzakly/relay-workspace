import { describe, expect, it } from 'vitest';
import {
  type AskQuestion,
  askRoundsOf,
  formatAskRound,
  formatAskRounds,
  formatAskRoundsCapped,
  splitAnswer,
} from './askRounds';

const q = (labels: string[], multiSelect = false): AskQuestion => ({
  question: 'Q1 - Pick: which one?',
  multiSelect,
  options: labels.map((label, i) => ({
    label,
    description: `about ${label}`,
    ...(i === 0 ? { recommended: true } : {}),
  })),
});

describe('splitAnswer', () => {
  it('finds a single pick', () => {
    expect(splitAnswer(q(['Alpha', 'Beta']), 'Beta')).toEqual({ chosen: [1], own: null });
  });

  it('finds several picks in option order', () => {
    expect(splitAnswer(q(['Alpha', 'Beta', 'Gamma'], true), 'Gamma, Alpha')).toEqual({
      chosen: [0, 2],
      own: null,
    });
  });

  it('keeps a typed answer as the own answer', () => {
    expect(splitAnswer(q(['Alpha', 'Beta']), 'option 2, and option 3')).toEqual({
      chosen: [],
      own: 'option 2, and option 3',
    });
  });

  it('separates picks from a typed answer', () => {
    expect(splitAnswer(q(['Alpha', 'Beta'], true), 'Alpha, my own idea')).toEqual({
      chosen: [0],
      own: 'my own idea',
    });
  });

  it('matches a label that holds a comma', () => {
    expect(splitAnswer(q(['Red, green', 'Red'], true), 'Red, green')).toEqual({
      chosen: [0],
      own: null,
    });
    expect(splitAnswer(q(['Red, green', 'Red', 'Blue'], true), 'Red, Blue')).toEqual({
      chosen: [1, 2],
      own: null,
    });
  });

  it('does not match part of a word', () => {
    expect(splitAnswer(q(['Al']), 'Alpha')).toEqual({ chosen: [], own: 'Alpha' });
  });

  it('gives nothing for no answer', () => {
    expect(splitAnswer(q(['Alpha']), undefined)).toEqual({ chosen: [], own: null });
  });
});

it('does not repeat a recommended tag the label already has', () => {
  const text = formatAskRound({
    questions: [q(['Alpha (Recommended)', 'Beta'])],
    answers: {},
  });
  expect(text).toContain('  1. Alpha (Recommended) — about Alpha (Recommended)\n');
});

describe('askRoundsOf', () => {
  it('pairs answered question cards with their answers', () => {
    const question = q(['Alpha', 'Beta']);
    const log = [
      JSON.stringify({ k: 'ask', id: 'a', ask: 'question', questions: [question] }),
      JSON.stringify({ k: 'ask', id: 'b', ask: 'question', questions: [question] }),
      JSON.stringify({ k: 'ask', id: 'p', ask: 'plan', questions: [] }),
      JSON.stringify({ k: 'ask_done', id: 'a', outcome: 'answered', answers: { x: 'Beta' } }),
      JSON.stringify({ k: 'ask_done', id: 'b', outcome: 'cancelled' }),
      JSON.stringify({ k: 'ask_done', id: 'p', outcome: 'approved' }),
      'not json',
    ].join('\n');
    expect(askRoundsOf(log)).toEqual([{ questions: [question], answers: { x: 'Beta' } }]);
  });
});

describe('formatAskRoundsCapped', () => {
  const r = { questions: [q(['Alpha'])], answers: { 'Q1 - Pick: which one?': 'Alpha' } };

  it('keeps every round when they fit', () => {
    expect(formatAskRoundsCapped([r, r], 10_000)).toBe(formatAskRounds([r, r]));
    expect(formatAskRoundsCapped([], 100)).toBe('');
  });

  it('drops the oldest rounds first', () => {
    const one = formatAskRounds([r]).length;
    const text = formatAskRoundsCapped([r, r, r], one * 2 + 10);
    expect(text.startsWith('(1 earlier round(s) left out)')).toBe(true);
    expect(text).toContain('Round 3');
    expect(text).not.toContain('Round 1\n');
  });
});

describe('formatAskRound', () => {
  it('lists numbered options, marks the pick and states the answer', () => {
    const text = formatAskRound({
      questions: [q(['Alpha', 'Beta'])],
      answers: { 'Q1 - Pick: which one?': 'Beta' },
    });
    expect(text).toBe(
      [
        'Q1 - Pick: which one?',
        '  1. Alpha — about Alpha (recommended)',
        '  2. Beta — about Beta [chosen]',
        '  Answer: 2. Beta',
      ].join('\n'),
    );
  });

  it('shows a typed answer and a missing one', () => {
    const a = formatAskRound({
      questions: [q(['Alpha'])],
      answers: { 'Q1 - Pick: which one?': 'x' },
    });
    expect(a).toContain('  Answer: own answer: x');
    const b = formatAskRound({ questions: [q(['Alpha'])], answers: {} });
    expect(b).toContain('  Answer: (no answer)');
  });

  it('heads each round', () => {
    const r = { questions: [q(['Alpha'])], answers: { 'Q1 - Pick: which one?': 'Alpha' } };
    const text = formatAskRounds([r, r]);
    expect(text.startsWith('Round 1\nQ1')).toBe(true);
    expect(text).toContain('\n\nRound 2\nQ1');
  });
});
