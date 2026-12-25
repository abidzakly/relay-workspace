import { describe, expect, it } from 'vitest';
import { attachToken, mentionAt, splitMentions } from './mentionParse';

describe('attachToken', () => {
  it('keeps a plain file name', () => {
    expect(attachToken('2026-12-15_13-10-02.png')).toBe('2026-12-15_13-10-02.png');
  });

  it('turns spaces and symbols into dashes, so the mention stays one token', () => {
    const token = attachToken('Screen Shot (2).png');
    expect(token).toBe('Screen-Shot--2-.png');
    const text = `see @${token}`;
    expect(mentionAt(text, text.length)?.query).toBe(token);
  });
});

describe('splitMentions with marks', () => {
  const marks = new Set(['red-1', 'merah-2']);

  it('turns a known mark into a token, without a / or .', () => {
    expect(splitMentions('cek @red-1 pada image @shot.png', marks)).toEqual([
      { text: 'cek ' },
      { mark: 'red-1', raw: '@red-1' },
      { text: ' pada image ' },
      { path: 'shot.png', raw: '@shot.png' },
    ]);
  });

  it('leaves trailing punctuation out of the mark', () => {
    expect(splitMentions('see @merah-2.', marks)).toEqual([
      { text: 'see ' },
      { mark: 'merah-2', raw: '@merah-2' },
      { text: '.' },
    ]);
  });

  it('keeps an unknown or unlisted name as text', () => {
    expect(splitMentions('see @red-9', marks)).toEqual([{ text: 'see @red-9' }]);
    expect(splitMentions('see @red-1')).toEqual([{ text: 'see @red-1' }]);
  });
});
