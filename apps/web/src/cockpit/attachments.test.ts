import { describe, expect, it } from 'vitest';
import { attachedTokens, attachName, type AttachFile } from './attachments';

const file = (name: string): AttachFile => ({
  id: name,
  file: new File(['x'], name, { type: 'image/png' }),
  preview: null,
});

describe('attachName', () => {
  it('keeps a real file name', () => {
    expect(attachName(new File(['x'], 'notes.md'), 0)).toBe('notes.md');
  });

  it('names a pasted screenshot by its place in the message', () => {
    expect(attachName(new File(['x'], 'image.png'), 1)).toBe('pasted-2.png');
    expect(attachName(new File(['x'], ''), 0)).toBe('pasted-1.png');
  });
});

describe('attachedTokens', () => {
  it('mentions files by the name they are sent under', () => {
    expect(attachedTokens([file('Screen Shot.png'), file('image.png')])).toEqual([
      'Screen-Shot.png',
      'pasted-2.png',
    ]);
  });
});
