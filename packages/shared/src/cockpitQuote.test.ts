import { describe, expect, it } from 'vitest';
import { formatQuoteMessage, selectionToBlockquote, splitLeadingBlockquote } from './cockpitQuote';

describe('selectionToBlockquote', () => {
  it('prefixes each line', () => {
    expect(selectionToBlockquote('a\nb')).toBe('> a\n> b');
  });

  it('trims outer whitespace', () => {
    expect(selectionToBlockquote('  hi  ')).toBe('> hi');
  });
});

describe('formatQuoteMessage', () => {
  it('joins quote and body', () => {
    expect(formatQuoteMessage('sel', 'why?')).toBe('> sel\n\nwhy?');
  });

  it('returns body only when quote empty', () => {
    expect(formatQuoteMessage('   ', 'only')).toBe('only');
  });

  it('returns quote only when body empty', () => {
    expect(formatQuoteMessage('sel', '')).toBe('> sel');
  });
});

describe('splitLeadingBlockquote', () => {
  it('splits a leading blockquote', () => {
    expect(splitLeadingBlockquote('> one\n> two\n\nquestion')).toEqual({
      quote: 'one\ntwo',
      body: 'question',
    });
  });

  it('leaves non-quoted text alone', () => {
    expect(splitLeadingBlockquote('no quote here')).toEqual({
      quote: null,
      body: 'no quote here',
    });
  });

  it('does not split `>` mid-message', () => {
    expect(splitLeadingBlockquote('line one\n> not a quote')).toEqual({
      quote: null,
      body: 'line one\n> not a quote',
    });
  });
});
