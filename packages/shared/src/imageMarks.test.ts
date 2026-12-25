import { describe, expect, it } from 'vitest';
import { MarkSchema, legendLine, markJson, markedName, type Mark } from './imageMarks';
import { FindingInputSchema, KeepImageSchema } from './testBench';

const box: Mark = {
  id: 'merah-1',
  color: 'red',
  tool: 'box',
  points: [
    [0.1, 0.2],
    [0.5, 0.6],
  ],
};

describe('image marks', () => {
  it('writes the legend line in pixels, naming the marked copy', () => {
    expect(legendLine(box, 'shot 1.png', { width: 1000, height: 500 })).toBe(
      '- @merah-1: red box on @shot-1.png, x 100–500, y 100–300 of 1000×500 px; labelled "merah-1" in @shot-1-marked.png',
    );
    expect(markedName('a.b.jpg')).toBe('a.b-marked.png');
  });

  it('round-trips a mark through its schema', () => {
    expect(MarkSchema.parse(markJson(box))).toEqual(markJson(box));
    expect(MarkSchema.safeParse({ ...markJson(box), points: [[2, 0]] }).success).toBe(false);
    expect(MarkSchema.safeParse({ ...markJson(box), id: 'a b' }).success).toBe(false);
  });

  it('keeps an image by id alone or with new marks', () => {
    const id = '0123456789abcdef';
    expect(KeepImageSchema.parse(id)).toBe(id);
    expect(KeepImageSchema.parse({ id, marks: [] })).toEqual({ id, marks: [] });
    expect(KeepImageSchema.safeParse('nope').success).toBe(false);
  });

  it('gives a finding an empty description by default', () => {
    expect(FindingInputSchema.parse({ title: 'Save stays off' }).description).toBe('');
  });
});
