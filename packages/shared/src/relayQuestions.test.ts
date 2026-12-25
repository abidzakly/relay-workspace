import { describe, expect, it } from 'vitest';
import { parseRelayQuestions, relayQuestionsInstruction } from './relayQuestions';

const block = (json: string) => '```relay-questions\n' + json + '\n```';

describe('parseRelayQuestions', () => {
  it('reads the questions and hides the block', () => {
    const text = `I read the code.\n\n${block(
      JSON.stringify({
        questions: [
          {
            question: 'Q1 - Shortcut: which key?',
            options: [
              { label: 'Alt+A', description: 'Free', recommended: true },
              { label: 'None' },
            ],
          },
        ],
      }),
    )}`;
    expect(parseRelayQuestions(text)).toEqual({
      rest: 'I read the code.',
      questions: [
        {
          question: 'Q1 - Shortcut: which key?',
          multiSelect: false,
          options: [
            { label: 'Alt+A', description: 'Free', recommended: true },
            { label: 'None', description: null },
          ],
        },
      ],
    });
  });

  it('takes a bare list, drops bad questions and options, and duplicates', () => {
    const { questions } = parseRelayQuestions(
      block(
        JSON.stringify([
          {
            question: 'A',
            multiSelect: true,
            options: [{ label: 'x' }, { label: 'x' }, { nope: 1 }],
          },
          { question: 'A', options: [{ label: 'y' }] },
          { question: 'B', options: [] },
          { options: [{ label: 'z' }] },
        ]),
      ),
    );
    expect(questions).toEqual([
      { question: 'A', multiSelect: true, options: [{ label: 'x', description: null }] },
    ]);
  });

  it('gives nothing for broken JSON, and hides a block still being written', () => {
    expect(parseRelayQuestions(`Hi\n${block('{bad')}`)).toEqual({ questions: [], rest: 'Hi' });
    expect(parseRelayQuestions('Hi\n```relay-questions\n{"questions": [')).toEqual({
      questions: [],
      rest: 'Hi',
    });
    expect(parseRelayQuestions('Plain text')).toEqual({ questions: [], rest: 'Plain text' });
  });

  it('the instruction example parses once filled in', () => {
    const example = relayQuestionsInstruction().slice(
      relayQuestionsInstruction().indexOf('```relay-questions'),
    );
    expect(parseRelayQuestions(example).questions).toHaveLength(1);
  });
});
