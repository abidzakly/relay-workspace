import { describe, expect, it } from 'vitest';
import { browserVoiceFor, chunksOf, restFrom, sentenceAt } from './speaker';

describe('chunksOf', () => {
  it('keeps a short reply whole', () => {
    expect(chunksOf('Two plus two is four.')).toEqual(['Two plus two is four.']);
  });
  it('splits at sentence ends under the limit and loses no words', () => {
    const text = Array.from(
      { length: 12 },
      (_, i) => `This is sentence number ${i + 1} of a long story.`,
    ).join(' ');
    const parts = chunksOf(text, 120);
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.every((p) => p.length <= 120)).toBe(true);
    expect(parts.join(' ')).toBe(text);
  });
  it('cuts a sentence with no end at a space', () => {
    const parts = chunksOf('word '.repeat(100).trim(), 50);
    expect(parts.every((p) => p.length <= 50)).toBe(true);
    expect(parts.join(' ').split(' ')).toHaveLength(100);
  });
  it('speaks the first sentence on its own, so the voice starts sooner', () => {
    const parts = chunksOf('Sudah aku buka. Ada lima MR terbuka. Semuanya menunggu review.');
    expect(parts[0]).toBe('Sudah aku buka.');
    expect(parts[1]).toBe('Ada lima MR terbuka. Semuanya menunggu review.');
  });
  it('caps a long first sentence', () => {
    const parts = chunksOf('kata '.repeat(80).trim() + '.');
    expect(parts[0]!.length).toBeLessThanOrEqual(160);
  });
});

describe('browserVoiceFor', () => {
  const list = [
    { lang: 'en-US', localService: true, name: 'Samantha' },
    { lang: 'id-ID', localService: false, name: 'Google Bahasa Indonesia' },
    { lang: 'id_ID', localService: true, name: 'Damayanti' },
  ];
  it('picks a local voice of the language', () => {
    expect(browserVoiceFor('id', list)?.name).toBe('Damayanti');
    expect(browserVoiceFor('en', list)?.name).toBe('Samantha');
  });
  it('is null when the browser has none', () => {
    expect(browserVoiceFor('id', [list[0]!])).toBeNull();
  });
});

describe('pause point', () => {
  const piece = 'First one. Second one is longer. Third.';
  it('finds the sentence being said', () => {
    expect(sentenceAt(piece, 0)).toBe(0);
    expect(sentenceAt(piece, 12)).toBe(1);
    expect(sentenceAt(piece, 40)).toBe(2);
    expect(sentenceAt(piece, 999)).toBe(2);
  });
  it('resumes from the start of the cut sentence, then the rest', () => {
    expect(restFrom([piece, 'Next piece.'], 0, 1)).toBe('Second one is longer. Third. Next piece.');
    expect(restFrom(['A.', 'B. C.'], 1, 1)).toBe('C.');
    expect(restFrom(['A.'], 3, 0)).toBe('');
  });
});
