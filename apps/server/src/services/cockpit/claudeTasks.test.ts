import { describe, expect, it } from 'vitest';
import { ClaudeTasks } from './claudeTasks';

describe('ClaudeTasks', () => {
  it('takes a TodoWrite list whole', () => {
    const t = new ClaudeTasks();
    expect(
      t.onToolUse('u1', 'TodoWrite', {
        todos: [
          { content: 'Read', status: 'completed', activeForm: 'Reading' },
          { content: 'Write', status: 'in_progress', activeForm: 'Writing' },
        ],
      }),
    ).toEqual([
      { text: 'Read', status: 'done' },
      { text: 'Write', status: 'in_progress' },
    ]);
    expect(t.onToolUse('u2', 'TodoWrite', { todos: [] })).toEqual([]);
  });

  it('builds a list from TaskCreate and TaskUpdate, under the id the result names', () => {
    const t = new ClaudeTasks();
    t.onToolUse('c1', 'TaskCreate', { subject: 'First' });
    t.onToolResult('c1', 'Task #1 created successfully: First');
    t.onToolUse('c2', 'TaskCreate', { subject: 'Second' });
    t.onToolResult('c2', 'Task #5 created successfully: Second');
    expect(t.onToolUse('x', 'TaskUpdate', { taskId: '5', status: 'in_progress' })).toEqual([
      { text: 'First', status: 'pending' },
      { text: 'Second', status: 'in_progress' },
    ]);
    expect(t.onToolUse('y', 'TaskUpdate', { taskId: '1', status: 'deleted' })).toEqual([
      { text: 'Second', status: 'in_progress' },
    ]);
  });

  it('ignores other tools and unknown task ids', () => {
    const t = new ClaudeTasks();
    expect(t.onToolUse('a', 'Read', { file_path: 'x' })).toBeNull();
    expect(t.onToolUse('b', 'TaskUpdate', { taskId: '9', status: 'completed' })).toBeNull();
  });
});
