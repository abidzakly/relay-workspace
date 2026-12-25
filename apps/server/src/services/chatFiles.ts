import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CHAT_FILE_MAX_BYTES, type ChatFileRef, type ChatFilesUpload } from '@relay/shared';
import { ActionError } from './actionError';
import type { AiImage } from './cockpit/host';

/**
 * Files sent with a question in an AI chat, kept in Relay's data folder (`<data>/chat-files/<id>/<name>`), never on
 * GitLab. Only images and text files are taken: images go to the AI as images, text is read into the prompt.
 * Files no saved chat refers to are removed after `CHAT_FILE_KEEP_MS`.
 */

export const CHAT_FILE_KEEP_MS = 30 * 24 * 60 * 60_000;
/** Text read into the prompt: per file, and for all files of one question together. */
export const CHAT_TEXT_FILE_CHARS = 100_000;
export const CHAT_TEXT_TOTAL_CHARS = 200_000;
/** Images sent with one question; the rest go by name. */
export const CHAT_IMAGES_PER_ASK = 10;
const CHAT_IMAGE_BYTES_PER_ASK = 20 * 1024 * 1024;

const ID_RE = /^[a-f0-9]{24}$/;

type ImageType = AiImage['mediaType'];

/** The image type from the file's first bytes (not its name). */
export function sniffImage(b: Buffer): ImageType | null {
  if (
    b.length >= 8 &&
    b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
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

/** UTF-8 text without NUL bytes (logs, Markdown, JSON, code…). */
export function isText(b: Buffer): boolean {
  if (b.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(b);
    return true;
  } catch {
    return false;
  }
}

/** A file name safe on disk; the shown name stays in the ref. */
const diskName = (s: string) =>
  s
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/^\.+/, '')
    .slice(-120) || 'file';

export interface ChatFileContent {
  ref: ChatFileRef;
  bytes: Buffer;
  /** Set for images. */
  mime: ImageType | null;
}

export class ChatFileStore {
  constructor(private readonly d: { dir: string; now?: () => number; newId?: () => string }) {}

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  async save(upload: ChatFilesUpload): Promise<ChatFileRef[]> {
    const checked = upload.files.map((f) => {
      const bytes = Buffer.from(f.dataBase64, 'base64');
      if (bytes.length > CHAT_FILE_MAX_BYTES) {
        throw new ActionError(413, 'chat_file_too_large', `${f.name} is over 5 MB.`, {
          name: f.name,
        });
      }
      const kind = sniffImage(bytes) ? 'image' : isText(bytes) ? 'text' : null;
      if (!kind) {
        throw new ActionError(
          415,
          'chat_file_unsupported',
          `${f.name}: the AI reads images and text files only (not PDF or other binary files).`,
          { name: f.name },
        );
      }
      return { name: f.name, bytes, kind: kind as ChatFileRef['kind'] };
    });
    const out: ChatFileRef[] = [];
    for (const f of checked) {
      const id = this.d.newId?.() ?? randomBytes(12).toString('hex');
      const dir = join(this.d.dir, id);
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await writeFile(join(dir, diskName(f.name)), f.bytes, { mode: 0o600 });
      out.push({ id, name: f.name, kind: f.kind, size: f.bytes.length });
    }
    return out;
  }

  /** The saved file of an id; null when gone (swept) or never saved. */
  async read(id: string): Promise<{ name: string; bytes: Buffer; mime: ImageType | null } | null> {
    if (!ID_RE.test(id)) return null;
    const dir = join(this.d.dir, id);
    const names = await readdir(dir).catch(() => [] as string[]);
    const name = names[0];
    if (!name) return null;
    const bytes = await readFile(join(dir, name)).catch(() => null);
    if (!bytes) return null;
    return { name, bytes, mime: sniffImage(bytes) };
  }

  /** The files of refs that still exist, in order. */
  async contents(refs: readonly ChatFileRef[]): Promise<ChatFileContent[]> {
    const out: ChatFileContent[] = [];
    for (const ref of refs) {
      const f = await this.read(ref.id);
      if (f) out.push({ ref, bytes: f.bytes, mime: f.mime });
    }
    return out;
  }

  /**
   * What the AI gets for the files of a chat: images (unless `skipImages`) and a prompt block that names every file
   * and holds the text files. Files sent earlier in the chat come first, the question's own last.
   */
  async aiInput(
    refs: readonly ChatFileRef[],
    opts: { skipImages?: boolean | undefined } = {},
  ): Promise<{ images: AiImage[]; text: string }> {
    const unique = [...new Map(refs.map((r) => [r.id, r])).values()];
    if (unique.length === 0) return { images: [], text: '' };
    const files = await this.contents(unique);
    const images: AiImage[] = [];
    let imageBytes = 0;
    let textLeft = CHAT_TEXT_TOTAL_CHARS;
    const lines: string[] = [];
    for (const f of files) {
      if (f.mime) {
        const fits =
          !opts.skipImages &&
          images.length < CHAT_IMAGES_PER_ASK &&
          imageBytes + f.bytes.length <= CHAT_IMAGE_BYTES_PER_ASK;
        if (fits) {
          images.push({ mediaType: f.mime, dataBase64: f.bytes.toString('base64') });
          imageBytes += f.bytes.length;
          lines.push(`- ${f.ref.name}: image ${images.length} of the attached images.`);
        } else {
          lines.push(
            `- ${f.ref.name}: an image you cannot see${opts.skipImages ? '' : ' (too many or too large)'}. Rely on what the user says about it.`,
          );
        }
        continue;
      }
      const text = f.bytes.toString('utf8');
      const room = Math.min(CHAT_TEXT_FILE_CHARS, Math.max(0, textLeft));
      if (room === 0) {
        lines.push(`- ${f.ref.name}: a text file left out (the attached text is too long).`);
        continue;
      }
      const cut = text.length > room;
      const shown = cut ? text.slice(0, room) : text;
      textLeft -= shown.length;
      lines.push(
        `- ${f.ref.name}${cut ? ` (first ${room} of ${text.length} characters)` : ''}:\n\`\`\`\`\n${shown}\n\`\`\`\``,
      );
    }
    const gone = unique.length - files.length;
    if (gone > 0) lines.push(`- ${gone} earlier file(s) are no longer available.`);
    return {
      images,
      text: `Files the user attached to this chat:\n${lines.join('\n')}`,
    };
  }

  /** Removes files older than `CHAT_FILE_KEEP_MS` that no saved chat refers to. */
  async sweep(keep: ReadonlySet<string>): Promise<number> {
    const cutoff = this.now() - CHAT_FILE_KEEP_MS;
    const ids = await readdir(this.d.dir).catch(() => [] as string[]);
    let removed = 0;
    for (const id of ids) {
      if (!ID_RE.test(id) || keep.has(id)) continue;
      const st = await stat(join(this.d.dir, id)).catch(() => null);
      if (!st || st.mtimeMs > cutoff) continue;
      await rm(join(this.d.dir, id), { recursive: true, force: true });
      removed += 1;
    }
    return removed;
  }

  /** Removes these files now (a saved chat that held them was dropped). */
  async remove(ids: Iterable<string>): Promise<void> {
    for (const id of ids) {
      if (ID_RE.test(id)) await rm(join(this.d.dir, id), { recursive: true, force: true });
    }
  }
}

/** The question with the chat's files described after it, for a template's `question` var. */
export function withFiles(question: string, filesText: string): string {
  return filesText ? `${question}\n\n${filesText}` : question;
}
