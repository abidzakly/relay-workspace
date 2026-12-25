import type { ConversationEvent } from '@relay/shared';
import { describe, expect, it } from 'vitest';
import { BlockTasks } from './blockTasks';

function setup() {
  const out: ConversationEvent[] = [];
  const tasks = new BlockTasks((e) => out.push(e));
  return { out, tasks };
}

describe('BlockTasks', () => {
  it('emits a list once its block closes, and only when it changed', () => {
    const { out, tasks } = setup();
    tasks.see({ k: 'text_delta', text: 'On it.\n```relay-tasks\n- [x] A\n' });
    expect(out).toEqual([]);
    tasks.see({ k: 'text_delta', text: '- [ ] B\n```' });
    tasks.see({ k: 'text_delta', text: ' `' });
    expect(out).toEqual([
      {
        k: 'tasks',
        source: 'block',
        items: [
          { text: 'A', status: 'done' },
          { text: 'B', status: 'pending' },
        ],
      },
    ]);
  });

  it('prefers a native list for the rest of the session', () => {
    const { out, tasks } = setup();
    tasks.native([{ text: 'Native', status: 'pending' }]);
    tasks.see({ k: 'text', text: '```relay-tasks\n- [x] Block\n```' });
    expect(out).toEqual([
      { k: 'tasks', source: 'todo', items: [{ text: 'Native', status: 'pending' }] },
    ]);
  });

  it('starts over with each prompt', () => {
    const { out, tasks } = setup();
    tasks.see({ k: 'text', text: '```relay-tasks\n- [ ] A\n```' });
    tasks.see({ k: 'user', text: 'next' });
    tasks.see({ k: 'text', text: 'no block here `code`' });
    expect(out).toHaveLength(1);
  });
});
