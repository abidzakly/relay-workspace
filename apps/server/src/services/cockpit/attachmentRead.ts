import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, sep } from 'node:path';
import { CockpitHostError } from './host';

/** The image kinds a sent message can show again; anything else is not read back. */
const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

/** Uploads are 5 MB at most; a little room for the encoding. */
const MAX_BYTES = 6 * 1024 * 1024;

export interface AttachmentImage {
  dataBase64: string;
  mime: string;
}

/**
 * Reads back an image sent with a message, so the chat can show it again. Only a file inside `root` (the attachments
 * folder it was saved to), after links are resolved, and only an image: a path elsewhere reads as not found.
 */
export async function readAttachmentImage(root: string, path: string): Promise<AttachmentImage> {
  const mime = IMAGE_MIME[extname(path).slice(1).toLowerCase()];
  if (!mime) throw new CockpitHostError('not_an_image', 'Only images are shown again.', 415);
  const gone = () => new CockpitHostError('attachment_not_found', 'No such attachment.', 404);
  const [realRoot, real] = await Promise.all([
    realpath(root).catch(() => null),
    realpath(path).catch(() => null),
  ]);
  if (!realRoot || !real || !real.startsWith(realRoot + sep)) throw gone();
  const st = await stat(real);
  if (!st.isFile() || st.size > MAX_BYTES) throw gone();
  return { dataBase64: (await readFile(real)).toString('base64'), mime };
}
