import { describe, expect, it } from 'vitest';
import { splitAttachmentPaths, withAttachmentPaths } from '@relay/shared';
import type { AttachFile } from './attachments';
import {
  fitsLimit,
  legendLine,
  markedName,
  markHexes,
  MARK_HEX,
  markTokens,
  nextMarkId,
  parseLegend,
  splitLegend,
  withLegend,
  type Mark,
} from './marks';

const box = (id: string, color: Mark['color'] = 'red'): Mark => ({
  id,
  color,
  tool: 'box',
  points: [
    [0.1, 0.2],
    [0.5, 0.4],
  ],
});

const file = (name: string, marks: Mark[] = []): AttachFile => ({
  id: name,
  file: new File(['x'], name, { type: 'image/png' }),
  preview: 'blob:x',
  marks,
});

describe('nextMarkId', () => {
  it('numbers each colour across the whole message', () => {
    const all = [box('merah-1'), box('merah-2'), box('kuning-1', 'yellow')];
    expect(nextMarkId(all, 'red', 'merah')).toBe('merah-3');
    expect(nextMarkId(all, 'yellow', 'kuning')).toBe('kuning-2');
    expect(nextMarkId(all, 'blue', 'biru')).toBe('biru-1');
  });

  it('never reuses a number after one is removed in the middle', () => {
    expect(nextMarkId([box('red-1'), box('red-3')], 'red', 'red')).toBe('red-4');
  });
});

describe('legend', () => {
  it('says where each mark is, on which image, in pixels', () => {
    expect(legendLine(box('merah-1'), 'shot.png', { width: 1000, height: 500 })).toBe(
      '- @merah-1: red box on @shot.png, x 100–500, y 100–200 of 1000×500 px; labelled "merah-1" in @shot-marked.png',
    );
  });

  it('goes under the text and comes off again for the chat', () => {
    const sent = withLegend('fix @merah-1', ['- @merah-1: …']);
    expect(sent).toContain('Marked areas.');
    expect(splitLegend(sent)).toBe('fix @merah-1');
    expect(withLegend('plain', [])).toBe('plain');
  });

  it('comes off before the attachment list is split', () => {
    const raw = withAttachmentPaths(withLegend('look', ['- @red-1: …']), ['/a/user-1-shot.png']);
    const { text, paths } = splitAttachmentPaths(raw);
    expect(paths).toEqual(['/a/user-1-shot.png']);
    expect(splitLegend(text)).toBe('look');
  });
});

describe('files', () => {
  it('names the marked copy after the image', () => {
    expect(markedName('shot.png')).toBe('shot-marked.png');
    expect(markedName('noext')).toBe('noext-marked.png');
  });

  it('offers each mark to @', () => {
    expect(markTokens([file('a.png', [box('red-1')]), file('b.png')])).toEqual(['red-1']);
  });

  it('counts the marked copies toward the limit', () => {
    const nine = Array.from({ length: 9 }, (_, i) => file(`f${i}.png`));
    expect(fitsLimit(nine)).toBe(true);
    expect(fitsLimit([...nine, file('m.png', [box('red-1')])])).toBe(false);
  });
});

describe('splitAttachmentPaths', () => {
  it('leaves a message without files alone', () => {
    expect(splitAttachmentPaths('hello')).toEqual({ text: 'hello', paths: [] });
  });
});

describe('parseLegend', () => {
  it('reads back every mark the legend lists', () => {
    const size = { width: 100, height: 50 };
    const text = withLegend('see @red-1 and @biru-2', [
      legendLine(box('red-1'), 'Shot (1).png', size),
      legendLine({ ...box('biru-2', 'blue'), tool: 'pen' }, 'b.png', size),
    ]);
    expect(parseLegend(text)).toEqual([
      { id: 'red-1', color: 'red', marked: 'Shot--1--marked.png' },
      { id: 'biru-2', color: 'blue', marked: 'b-marked.png' },
    ]);
  });

  it('finds nothing in a message without marks', () => {
    expect(parseLegend('plain text\n- @red-1: red box on @a.png')).toEqual([]);
  });

  it('gives each mark its colour for the highlights', () => {
    expect(markHexes([file('a.png', [box('red-1'), box('kuning-1', 'yellow')])])).toEqual(
      new Map([
        ['red-1', MARK_HEX.red],
        ['kuning-1', MARK_HEX.yellow],
      ]),
    );
  });
});
