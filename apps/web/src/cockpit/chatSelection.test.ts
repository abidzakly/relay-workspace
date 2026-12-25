import { describe, expect, it } from 'vitest';
import { EMPTY, nextSelection, type Selection } from './chatSelection';

const order = ['a', 'b', 'c', 'd', 'e'];
const toggle = (cur: Selection, id: string) =>
  nextSelection(cur, id, 'chats', { range: false }, order);

describe('nextSelection', () => {
  it('adds and removes one row with Cmd/Ctrl-click, and lets go when none is left', () => {
    const one = toggle(EMPTY, 'b');
    expect(one).toEqual({ ids: ['b'], anchor: 'b', scope: 'chats' });
    const two = toggle(one, 'd');
    expect(two.ids).toEqual(['b', 'd']);
    expect(toggle(toggle(two, 'b'), 'd')).toEqual(EMPTY);
  });

  it('takes the rows between the last pick and a Shift-click, either way', () => {
    const from = toggle(EMPTY, 'b');
    expect(nextSelection(from, 'd', 'chats', { range: true }, order).ids).toEqual(['b', 'c', 'd']);
    const back = toggle(EMPTY, 'd');
    expect(nextSelection(back, 'a', 'chats', { range: true }, order).ids).toEqual([
      'd',
      'a',
      'b',
      'c',
    ]);
  });

  it('treats a Shift-click with nothing picked as a single pick', () => {
    expect(nextSelection(EMPTY, 'c', 'chats', { range: true }, order).ids).toEqual(['c']);
  });

  it('lets go of chats when a workspace session is picked', () => {
    const chats = toggle(EMPTY, 'a');
    expect(nextSelection(chats, 'w1', 'work', { range: false }, ['w1'])).toEqual({
      ids: ['w1'],
      anchor: 'w1',
      scope: 'work',
    });
  });
});
