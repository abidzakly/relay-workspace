import { describe, expect, it } from 'vitest';
import { chatImageFor } from './BenchFindingAction';

const paths = [
  '/data/s/attachments/g1/user-1-pasted-1.png',
  '/data/s/attachments/g2/user-2-screen.png',
];

describe('chatImageFor', () => {
  it('finds a chat image by path, by file name, or by its name before Relay saved it', () => {
    expect(chatImageFor(paths[0]!, paths)).toBe(paths[0]);
    expect(chatImageFor('user-2-screen.png', paths)).toBe(paths[1]);
    expect(chatImageFor('screen.png', paths)).toBe(paths[1]);
    expect(chatImageFor('/elsewhere/screen.png', paths)).toBe(paths[1]);
  });

  it('never picks a file that was not attached in the chat', () => {
    expect(chatImageFor('secret.png', paths)).toBeNull();
  });
});
