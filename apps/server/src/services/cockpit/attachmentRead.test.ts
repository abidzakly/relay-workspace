import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readAttachmentImage } from './attachmentRead';

describe('readAttachmentImage', () => {
  let base: string;
  let root: string;
  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'relay-attach-'));
    root = join(base, 'attachments');
    await mkdir(join(root, 'g1'), { recursive: true });
    await writeFile(join(root, 'g1', 'shot.png'), Buffer.from([1, 2, 3]));
    await writeFile(join(base, 'secret.png'), Buffer.from([9]));
    await writeFile(join(root, 'g1', 'notes.txt'), 'hi');
  });
  afterEach(() => rm(base, { recursive: true, force: true }));

  it('reads an image saved under the attachments folder', async () => {
    const r = await readAttachmentImage(root, join(root, 'g1', 'shot.png'));
    expect(r).toEqual({ dataBase64: Buffer.from([1, 2, 3]).toString('base64'), mime: 'image/png' });
  });

  it('refuses a path outside it, also through ../ and a link', async () => {
    await expect(readAttachmentImage(root, join(base, 'secret.png'))).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      readAttachmentImage(root, join(root, 'g1', '..', '..', 'secret.png')),
    ).rejects.toMatchObject({ status: 404 });
    await symlink(join(base, 'secret.png'), join(root, 'g1', 'link.png'));
    await expect(readAttachmentImage(root, join(root, 'g1', 'link.png'))).rejects.toMatchObject({
      status: 404,
    });
  });

  it('refuses anything that is not an image', async () => {
    await expect(readAttachmentImage(root, join(root, 'g1', 'notes.txt'))).rejects.toMatchObject({
      status: 415,
    });
  });
});
