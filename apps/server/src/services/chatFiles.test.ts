import { mkdtemp, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CHAT_FILE_KEEP_MS,
  CHAT_TEXT_FILE_CHARS,
  ChatFileStore,
  isText,
  sniffImage,
  withFiles,
} from './chatFiles';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64');

let dir: string;
let n = 0;
const store = (now?: () => number) =>
  new ChatFileStore({
    dir,
    ...(now ? { now } : {}),
    newId: () => (n++).toString(16).padStart(24, '0'),
  });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'chat-files-'));
  n = 1;
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('sniffImage / isText', () => {
  it('knows images by their bytes, not their name', () => {
    expect(sniffImage(PNG)).toBe('image/png');
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImage(Buffer.from('GIF89a...'))).toBe('image/gif');
    expect(sniffImage(Buffer.from('RIFF0000WEBPVP8 '))).toBe('image/webp');
    expect(sniffImage(Buffer.from('hello'))).toBeNull();
  });
  it('takes UTF-8 text, refuses binary', () => {
    expect(isText(Buffer.from('a log line\nnext ✓'))).toBe(true);
    expect(isText(Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]))).toBe(false);
    expect(isText(Buffer.from([0xc3, 0x28]))).toBe(false);
  });
});

describe('ChatFileStore', () => {
  it('saves images and text, refuses other files', async () => {
    const s = store();
    const refs = await s.save({
      files: [
        { name: 'shot.png', dataBase64: b64(PNG) },
        { name: 'app.log', dataBase64: b64('boom') },
      ],
    });
    expect(refs.map((r) => [r.name, r.kind])).toEqual([
      ['shot.png', 'image'],
      ['app.log', 'text'],
    ]);
    expect((await s.read(refs[1]!.id))?.bytes.toString()).toBe('boom');
    await expect(
      s.save({ files: [{ name: 'doc.pdf', dataBase64: b64(Buffer.from([0x25, 0, 0xff])) }] }),
    ).rejects.toMatchObject({ status: 415, code: 'chat_file_unsupported' });
  });

  it('reads nothing outside its folder', async () => {
    const s = store();
    expect(await s.read('../etc')).toBeNull();
    expect(await s.read('ffffffffffffffffffffffff')).toBeNull();
  });

  it('gives the AI images and text, or only names when images are skipped', async () => {
    const s = store();
    const refs = await s.save({
      files: [
        { name: 'shot.png', dataBase64: b64(PNG) },
        { name: 'notes.md', dataBase64: b64('# Hi') },
      ],
    });
    const full = await s.aiInput(refs);
    expect(full.images).toHaveLength(1);
    expect(full.text).toContain('shot.png: image 1');
    expect(full.text).toContain('# Hi');
    const skipped = await s.aiInput(refs, { skipImages: true });
    expect(skipped.images).toHaveLength(0);
    expect(skipped.text).toContain('shot.png: an image you cannot see');
  });

  it('cuts long text files', async () => {
    const s = store();
    const refs = await s.save({
      files: [{ name: 'big.log', dataBase64: b64('x'.repeat(CHAT_TEXT_FILE_CHARS + 10)) }],
    });
    const { text } = await s.aiInput(refs);
    expect(text).toContain(`first ${CHAT_TEXT_FILE_CHARS} of ${CHAT_TEXT_FILE_CHARS + 10}`);
  });

  it('sweeps old files no chat holds', async () => {
    const now = Date.now();
    const s = store(() => now);
    const [a, b] = await s.save({
      files: [
        { name: 'a.txt', dataBase64: b64('a') },
        { name: 'b.txt', dataBase64: b64('b') },
      ],
    });
    const old = new Date(now - CHAT_FILE_KEEP_MS - 1000);
    await utimes(join(dir, a!.id), old, old);
    await utimes(join(dir, b!.id), old, old);
    expect(await s.sweep(new Set([b!.id]))).toBe(1);
    expect(await s.read(a!.id)).toBeNull();
    expect(await s.read(b!.id)).not.toBeNull();
  });
});

describe('withFiles', () => {
  it('appends the files block', () => {
    expect(withFiles('q', '')).toBe('q');
    expect(withFiles('q', 'F')).toBe('q\n\nF');
  });
});
