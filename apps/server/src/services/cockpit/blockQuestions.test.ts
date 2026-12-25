import type { ConversationEvent } from '@relay/shared';
import { describe, expect, it } from 'vitest';
import { BLOCK_QUESTIONS_TOOL, BlockQuestions } from './blockQuestions';
import { staleReply, type AskEvent } from './staleAsks';

const block =
  '```relay-questions\n' +
  JSON.stringify({
    questions: [
      {
        question: 'Q1 - Key: which shortcut?',
        options: [{ label: 'Alt+A', recommended: true }, { label: 'None' }],
      },
    ],
  }) +
  '\n```';

function setup() {
  const events: ConversationEvent[] = [];
  const q = new BlockQuestions('codex', (e) => {
    q.see(e);
    events.push(e);
  });
  const say = (e: ConversationEvent) => q.see(e);
  return { q, events, say };
}

describe('BlockQuestions', () => {
  it('turns a block at the end of a turn into a question card', () => {
    const { q, events, say } = setup();
    say({ k: 'text', text: 'I read the code.' });
    say({ k: 'text_delta', text: `\n\n${block.slice(0, 20)}` });
    say({ k: 'text_delta', text: block.slice(20) });
    expect(q.turnDone()).toBe(true);
    expect(q.pending).toBe(true);
    expect(events).toEqual([
      {
        k: 'ask',
        id: 'codex-questions-1',
        ask: 'question',
        tool: BLOCK_QUESTIONS_TOOL,
        summary: 'The agent has a question',
        detail: null,
        plan: null,
        questions: [
          {
            question: 'Q1 - Key: which shortcut?',
            multiSelect: false,
            options: [
              { label: 'Alt+A', description: null, recommended: true },
              { label: 'None', description: null },
            ],
          },
        ],
        canRemember: false,
      },
    ]);
  });

  it('gives nothing for a turn without a block, or one that failed', () => {
    const { q, say } = setup();
    say({ k: 'text', text: 'Just a plan.' });
    expect(q.turnDone()).toBe(false);
    say({ k: 'text', text: block });
    say({ k: 'turn', outcome: 'stopped' });
    expect(q.turnDone()).toBe(false);
    expect(q.pending).toBe(false);
  });

  it('answers become the next message, and the card keeps them', () => {
    const { q, events, say } = setup();
    say({ k: 'text', text: block });
    q.turnDone();
    // Other messages do not close it.
    say({ k: 'user', text: 'something else' });
    expect(q.pending).toBe(true);
    const reply = q.answer({
      type: 'answer',
      id: 'codex-questions-1',
      allow: true,
      answers: { 'Q1 - Key: which shortcut?': 'Alt+A' },
    });
    expect(reply).toBe(
      [
        'My answers to your questions (options numbered as you gave them, my picks marked [chosen]):',
        '',
        'Q1 - Key: which shortcut?',
        '  1. Alt+A (recommended) [chosen]',
        '  2. None',
        '  Answer: 1. Alt+A',
        '',
        'Continue with these answers.',
      ].join('\n'),
    );
    expect(events.at(-1)).toEqual({
      k: 'ask_done',
      id: 'codex-questions-1',
      outcome: 'answered',
      answers: { 'Q1 - Key: which shortcut?': 'Alt+A' },
    });
    expect(q.pending).toBe(false);
  });

  it('dismiss closes without a message; discuss sends the note; other ids are not its own', () => {
    const { q, events, say } = setup();
    say({ k: 'text', text: block });
    q.turnDone();
    say({ k: 'text', text: block });
    q.turnDone();
    expect(q.answer({ type: 'answer', id: 'codex-plan-1', allow: true })).toBeUndefined();
    expect(
      q.answer({ type: 'answer', id: 'codex-questions-1', allow: false, dismiss: true }),
    ).toBeNull();
    expect(events.at(-1)).toEqual({ k: 'ask_done', id: 'codex-questions-1', outcome: 'cancelled' });
    expect(q.pending).toBe(true);
    const note = q.answer({
      type: 'answer',
      id: 'codex-questions-2',
      allow: false,
      discuss: true,
      message: 'Why Alt?',
    });
    expect(note).toContain('Why Alt?');
    expect(events.at(-1)).toMatchObject({ outcome: 'discussed' });
    expect(q.pending).toBe(false);
  });
});

describe('staleReply for a Relay question card', () => {
  it('dismiss closes it without a message', () => {
    const ask = {
      k: 'ask',
      id: 'codex-questions-1',
      ask: 'question',
      tool: BLOCK_QUESTIONS_TOOL,
      summary: 's',
      detail: null,
      plan: null,
      questions: [],
      canRemember: false,
    } as AskEvent;
    expect(staleReply(ask, { type: 'answer', id: ask.id, allow: false, dismiss: true })).toEqual({
      outcome: 'cancelled',
      commands: [],
    });
  });
});
