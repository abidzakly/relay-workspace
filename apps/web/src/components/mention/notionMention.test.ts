import { describe, expect, it } from 'vitest';
import { mentionAt, splitMentions } from './mentionParse';

describe('@notion: mentions', () => {
  it('opens the Notion list while a label is typed', () => {
    const v = 'Follow @notion:lo';
    expect(mentionAt(v, v.length)).toEqual({ from: 7, query: 'notion:lo', mode: 'notion' });
  });

  it('splits a label out as its own token, without trailing punctuation', () => {
    const pieces = splitMentions('See @notion:login-spec, then @figma:hero.');
    expect(pieces).toEqual([
      { text: 'See ' },
      { notion: 'login-spec', raw: '@notion:login-spec' },
      { text: ', then ' },
      { figma: 'hero', raw: '@figma:hero' },
      { text: '.' },
    ]);
    expect(pieces.map((p) => ('text' in p ? p.text : p.raw)).join('')).toBe(
      'See @notion:login-spec, then @figma:hero.',
    );
  });
});
