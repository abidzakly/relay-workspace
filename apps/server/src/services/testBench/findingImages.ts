import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  UPLOAD_IMAGE_MAX_BYTES,
  type FindingImage,
  type FindingImageUpload,
  type UPLOAD_IMAGE_TYPES,
} from '@relay/shared';
import { ActionError } from '../actionError';

/**
 * Images a tester attaches to a finding: `<dir>/<findingId>/<imageId>.<ext>`, with `dir` = `<DATA_DIR>/testbench-findings`
 * (kept apart from `testbench/<runId>/`, the AI-run evidence the storage cleanup handles by run). The DB row holds the
 * metadata; the file name is built from it, never from a request. Storage cleanup removes the folder once the finding
 * is done (`cleanup/rules.ts`, "Finding images").
 */

type ImageMime = (typeof UPLOAD_IMAGE_TYPES)[number];

const EXT: Record<ImageMime, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

const FINDING_ID_RE = /^[0-9a-f-]{36}$/;
const IMAGE_ID_RE = /^[0-9a-f]{16}$/;

/** The type from the first bytes: the name and the browser's claim are not trusted (SVG is never accepted). */
export function sniffImage(b: Buffer): ImageMime | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
    return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && /^GIF8[79]a$/.test(b.subarray(0, 6).toString('latin1'))) return 'image/gif';
  if (
    b.length >= 12 &&
    b.subarray(0, 4).toString('latin1') === 'RIFF' &&
    b.subarray(8, 12).toString('latin1') === 'WEBP'
  )
    return 'image/webp';
  return null;
}

export class FindingImageStore {
  constructor(readonly dir: string) {}

  private folder(findingId: string): string {
    if (!FINDING_ID_RE.test(findingId))
      throw new ActionError(422, 'bad_finding', 'Bad finding id.');
    return join(this.dir, findingId);
  }

  file(findingId: string, img: FindingImage): string {
    if (!IMAGE_ID_RE.test(img.id)) throw new ActionError(422, 'bad_image', 'Bad image id.');
    return join(this.folder(findingId), `${img.id}.${EXT[img.mime]}`);
  }

  /** The copy with the image's marks drawn (written by the browser, stored as is). */
  markedFile(findingId: string, img: FindingImage): string {
    if (!IMAGE_ID_RE.test(img.id)) throw new ActionError(422, 'bad_image', 'Bad image id.');
    return join(
      this.folder(findingId),
      `${img.id}-marked.${img.marked === 'image/jpeg' ? 'jpg' : 'png'}`,
    );
  }

  exists(findingId: string, img: FindingImage): boolean {
    try {
      return existsSync(this.file(findingId, img));
    } catch {
      return false;
    }
  }

  read(findingId: string, img: FindingImage, marked = false): Promise<Buffer> {
    return readFile(marked ? this.markedFile(findingId, img) : this.file(findingId, img));
  }

  /**
   * The image with new marks: the marked copy is written (or removed when no marks are left). Marks without a copy
   * are refused, so the copy and the marks never disagree.
   */
  async setMarks(
    findingId: string,
    img: FindingImage,
    m: Pick<FindingImageUpload, 'marks' | 'size' | 'markedBase64'>,
  ): Promise<FindingImage> {
    const { marks: _m, size: _s, marked: _k, ...base } = img;
    const copy = markedCopy(img.name, m);
    if (img.marked) await rm(this.markedFile(findingId, img), { force: true });
    if (!copy) return base;
    const next: FindingImage = { ...base, marks: copy.marks, size: copy.size, marked: copy.mime };
    await mkdir(this.folder(findingId), { recursive: true });
    await writeFile(this.markedFile(findingId, next), copy.buf);
    return next;
  }

  /** Decodes, checks and writes new images. Refuses the whole batch on one bad image (nothing is written then). */
  async save(findingId: string, uploads: readonly FindingImageUpload[]): Promise<FindingImage[]> {
    const ready = uploads.map((u) => {
      const buf = Buffer.from(u.dataBase64, 'base64');
      if (buf.length > UPLOAD_IMAGE_MAX_BYTES)
        throw new ActionError(413, 'image_too_large', `${u.name} is larger than 5 MB.`);
      const mime = sniffImage(buf);
      if (!mime)
        throw new ActionError(
          415,
          'not_an_image',
          `${u.name} is not a PNG, JPEG, GIF or WebP image.`,
        );
      const copy = markedCopy(u.name, u);
      const img: FindingImage = {
        id: randomBytes(8).toString('hex'),
        name: u.name,
        mime,
        ...(copy ? { marks: copy.marks, size: copy.size, marked: copy.mime } : {}),
      };
      return { buf, img, copy };
    });
    if (!ready.length) return [];
    await mkdir(this.folder(findingId), { recursive: true });
    for (const r of ready) {
      await writeFile(this.file(findingId, r.img), r.buf);
      if (r.copy) await writeFile(this.markedFile(findingId, r.img), r.copy.buf);
    }
    return ready.map((r) => r.img);
  }

  async remove(findingId: string, imgs: readonly FindingImage[]): Promise<void> {
    for (const img of imgs) {
      await rm(this.file(findingId, img), { force: true });
      await rm(this.markedFile(findingId, img), { force: true });
    }
  }

  async removeAll(findingId: string): Promise<void> {
    await rm(this.folder(findingId), { recursive: true, force: true });
  }
}

/** The checked marked copy of an image, or null when it has no marks. Marks need their copy and size. */
function markedCopy(
  name: string,
  m: Pick<FindingImageUpload, 'marks' | 'size' | 'markedBase64'>,
): {
  buf: Buffer;
  mime: 'image/png' | 'image/jpeg';
  marks: NonNullable<FindingImage['marks']>;
  size: { width: number; height: number };
} | null {
  if (!m.marks?.length) return null;
  if (!m.markedBase64 || !m.size)
    throw new ActionError(
      422,
      'marks_without_copy',
      `The marks on ${name} came without their image.`,
    );
  const buf = Buffer.from(m.markedBase64, 'base64');
  if (buf.length > UPLOAD_IMAGE_MAX_BYTES)
    throw new ActionError(
      413,
      'image_too_large',
      `The marked copy of ${name} is larger than 5 MB.`,
    );
  const mime = sniffImage(buf);
  if (mime !== 'image/png' && mime !== 'image/jpeg')
    throw new ActionError(415, 'not_an_image', `The marked copy of ${name} is not a PNG or JPEG.`);
  return { buf, mime, marks: m.marks, size: m.size };
}
