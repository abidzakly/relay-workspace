import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FindingImageStore } from './findingImages';

// The smallest PNG and JPEG the sniffer accepts (magic bytes are all it reads).
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0]).toString('base64');
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]).toString('base64');
const GIF = Buffer.from('GIF89a000').toString('base64');
const FINDING = '11111111-2222-3333-4444-555555555555';
const marks = [
  {
    id: 'red-1',
    color: 'red' as const,
    tool: 'box' as const,
    points: [
      [0, 0],
      [0.5, 0.5],
    ] as [number, number][],
  },
];
const size = { width: 10, height: 20 };

describe('FindingImageStore marks', () => {
  let dir: string;
  let store: FindingImageStore;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'finding-images-'));
    store = new FindingImageStore(dir);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('saves a marked image with its copy, and a plain one without', async () => {
    const [a, b] = await store.save(FINDING, [
      { name: 'a.png', dataBase64: PNG, marks, size, markedBase64: PNG },
      { name: 'b.png', dataBase64: PNG },
    ]);
    expect(a).toMatchObject({ name: 'a.png', marks, size, marked: 'image/png' });
    expect(existsSync(store.markedFile(FINDING, a!))).toBe(true);
    expect(b!.marked).toBeUndefined();
    expect(b!.marks).toBeUndefined();
  });

  it('refuses marks without their copy, and a copy that is not PNG or JPEG', async () => {
    await expect(
      store.save(FINDING, [{ name: 'a.png', dataBase64: PNG, marks, size }]),
    ).rejects.toMatchObject({ code: 'marks_without_copy' });
    await expect(
      store.save(FINDING, [{ name: 'a.png', dataBase64: PNG, marks, size, markedBase64: GIF }]),
    ).rejects.toMatchObject({ code: 'not_an_image' });
    expect(existsSync(join(dir, FINDING))).toBe(false);
  });

  it('replaces the copy when the marks change, and drops it when none are left', async () => {
    const [img] = await store.save(FINDING, [
      { name: 'a.png', dataBase64: PNG, marks, size, markedBase64: PNG },
    ]);
    const jpeg = await store.setMarks(FINDING, img!, { marks, size, markedBase64: JPG });
    expect(jpeg.marked).toBe('image/jpeg');
    expect(existsSync(store.markedFile(FINDING, img!))).toBe(false);
    expect((await readFile(store.markedFile(FINDING, jpeg)))[0]).toBe(0xff);

    const plain = await store.setMarks(FINDING, jpeg, { marks: [] });
    expect(plain).toEqual({ id: img!.id, name: 'a.png', mime: 'image/png' });
    expect(existsSync(store.markedFile(FINDING, jpeg))).toBe(false);
    expect(existsSync(store.file(FINDING, plain))).toBe(true);
  });

  it('removes the copy with its image', async () => {
    const [img] = await store.save(FINDING, [
      { name: 'a.png', dataBase64: PNG, marks, size, markedBase64: PNG },
    ]);
    await store.remove(FINDING, [img!]);
    expect(existsSync(store.file(FINDING, img!))).toBe(false);
    expect(existsSync(store.markedFile(FINDING, img!))).toBe(false);
  });
});
