import { describe, expect, it } from 'vitest';
import { parseRelayTasks, relayTasksInstruction, summarizeTasks, taskStatus } from './relayTasks';

const block = (body: string) => '```relay-tasks\n' + body + '\n```';

describe('parseRelayTasks', () => {
  it('reads a JSON list and hides the block', () => {
    const text = `Step two is done.\n\n${block(
      JSON.stringify({
        tasks: [
          { text: 'Read the code', status: 'done' },
          { text: 'Add the dot', status: 'in_progress' },
          { text: 'Ship it', status: 'pending' },
        ],
      }),
    )}`;
    expect(parseRelayTasks(text)).toEqual({
      rest: 'Step two is done.',
      tasks: [
        { text: 'Read the code', status: 'done' },
        { text: 'Add the dot', status: 'in_progress' },
        { text: 'Ship it', status: 'pending' },
      ],
    });
  });

  it('reads checkbox lines', () => {
    const { tasks } = parseRelayTasks(block('- [x] One\n- [~] Two\n- [ ] Three'));
    expect(tasks).toEqual([
      { text: 'One', status: 'done' },
      { text: 'Two', status: 'in_progress' },
      { text: 'Three', status: 'pending' },
    ]);
  });

  it('uses the last block and hides every one', () => {
    const text = `${block('- [ ] A')}\nmiddle\n${block('- [x] A')}`;
    expect(parseRelayTasks(text)).toEqual({
      rest: '\nmiddle',
      tasks: [{ text: 'A', status: 'done' }],
    });
  });

  it('hides a block still being written and gives no list', () => {
    expect(parseRelayTasks('Working.\n```relay-tasks\n{"tasks": [')).toEqual({
      rest: 'Working.',
      tasks: null,
    });
  });

  it('leaves text without a block alone', () => {
    expect(parseRelayTasks('plain')).toEqual({ rest: 'plain', tasks: null });
  });
});

describe('taskStatus', () => {
  it('reads the usual words and Cursor enums', () => {
    expect(taskStatus('completed')).toBe('done');
    expect(taskStatus('TODO_STATUS_IN_PROGRESS')).toBe('in_progress');
    expect(taskStatus('in progress')).toBe('in_progress');
    expect(taskStatus('whatever')).toBe('pending');
    expect(taskStatus(undefined)).toBe('pending');
  });
});

describe('summarizeTasks', () => {
  it('counts and names the current item', () => {
    expect(
      summarizeTasks([
        { text: 'A', status: 'done' },
        { text: 'B', status: 'pending' },
        { text: 'C', status: 'in_progress' },
      ]),
    ).toEqual({ done: 1, total: 3, current: 'C' });
  });

  it('is null for an empty list', () => {
    expect(summarizeTasks([])).toBeNull();
  });
});

it('the instruction shows a block the parser reads', () => {
  const sample = /```relay-tasks\n[\s\S]*?\n```/.exec(relayTasksInstruction())![0];
  expect(parseRelayTasks(sample).tasks).toHaveLength(3);
});
