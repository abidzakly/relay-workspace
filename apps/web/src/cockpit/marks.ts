import {
  legendLine,
  markBounds,
  markJson,
  markedName,
  UPLOAD_IMAGE_MAX_BYTES,
  type CardStartAttachment,
  type Mark,
  type MarkColor,
} from '@relay/shared';
import { attachToken } from '@/components/mention/mentionParse';
import { toBase64 } from '@/lib/base64';
import { attachName, ATTACH_FILES_MAX, toAttachments, type AttachFile } from './attachments';

/**
 * Marks drawn on an attached image before it is sent, so the agent knows where to look. Each mark is its own
 * `@`-mentionable name ("merah-1", "red-2"), unique in the message. On send the agent gets the image as it was, a copy
 * with every mark drawn and labelled, and a legend that ties each name to its colour, shape, image and area.
 */

export {
  MARK_COLORS,
  MARK_TOOLS,
  legendLine,
  markBounds,
  markedName,
  type Mark,
  type MarkColor,
  type MarkTool,
} from '@relay/shared';

export const MARK_HEX: Record<MarkColor, string> = {
  red: '#e5484d',
  yellow: '#f5b700',
  blue: '#3b82f6',
  green: '#2fa36b',
};

/** The next name for a mark of this colour: one more than the highest of that colour in the whole message. */
export function nextMarkId(all: readonly Mark[], color: MarkColor, word: string): string {
  let n = 0;
  for (const m of all) {
    if (m.color !== color) continue;
    const k = Number(m.id.slice(m.id.lastIndexOf('-') + 1));
    if (Number.isFinite(k)) n = Math.max(n, k);
  }
  return `${word}-${n + 1}`;
}

/** Every mark of the message, all images together. */
export const allMarks = (files: readonly AttachFile[]): Mark[] =>
  files.flatMap((f) => f.marks ?? []);

/** The marks' names as `@` suggests them. */
export const markTokens = (files: readonly AttachFile[]): string[] =>
  allMarks(files).map((m) => attachToken(m.id));

/** Marks' names as `@` suggests them, from the marks themselves (a Test Bench finding's saved and new marks). */
export const attachMarks = (marks: readonly Mark[]): string[] =>
  marks.map((m) => attachToken(m.id));

/** Each mark's name and the hex of its colour, for the `@` highlights. */
export const markHexes = (files: readonly AttachFile[]): Map<string, string> =>
  new Map(allMarks(files).map((m) => [m.id, MARK_HEX[m.color]]));

const LEGEND_HEAD = '\n\nMarked areas.';

/** The message plus its marks' legend (nothing added when there are no marks). */
export function withLegend(text: string, lines: readonly string[]): string {
  if (lines.length === 0) return text;
  return `${text}${LEGEND_HEAD} Each \`@<mark>\` in my message is one of these. The "-marked" copy shows every mark with its label; the original is unchanged. Focus on the marked areas:
${lines.join('\n')}`;
}

/** A mark as a sent message's legend names it: its name, colour, and the marked copy's `@` token. */
export interface SentMark {
  id: string;
  color: MarkColor;
  marked: string;
}

const LEGEND_LINE_RE = /^- @([\w.-]+): (red|yellow|blue|green) .* in @([\w.-]+)$/;

/** The marks listed in a sent message's legend (`legendLine` read back); none when it has no legend. */
export function parseLegend(text: string): SentMark[] {
  const at = text.lastIndexOf(LEGEND_HEAD);
  if (at < 0) return [];
  const out: SentMark[] = [];
  for (const line of text.slice(at).split('\n')) {
    const m = LEGEND_LINE_RE.exec(line);
    if (m) out.push({ id: m[1]!, color: m[2] as MarkColor, marked: m[3]! });
  }
  return out;
}

/** `withLegend` undone, for showing the message as the user wrote it. */
export function splitLegend(text: string): string {
  const at = text.lastIndexOf(LEGEND_HEAD);
  return at < 0 ? text : text.slice(0, at);
}

/** Files once the marked copies are added: over the limit, nothing is sent. */
export const filesWithCopies = (files: readonly AttachFile[]): number =>
  files.length + files.filter((f) => (f.marks?.length ?? 0) > 0).length;

export const fitsLimit = (files: readonly AttachFile[]): boolean =>
  filesWithCopies(files) <= ATTACH_FILES_MAX;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The image could not be read.'));
    img.src = src;
  });
}

/** Draws the marks on a canvas the size of the image (also the preview's label style, scaled). */
export function drawMarks(
  ctx: CanvasRenderingContext2D,
  marks: readonly Mark[],
  width: number,
  height: number,
): void {
  const line = Math.max(3, Math.round(Math.max(width, height) * 0.004));
  const font = Math.max(14, Math.round(Math.max(width, height) * 0.016));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const m of marks) {
    const pts = m.points.map(([x, y]) => [x * width, y * height] as const);
    ctx.strokeStyle = MARK_HEX[m.color];
    ctx.fillStyle = MARK_HEX[m.color];
    ctx.lineWidth = line;
    ctx.beginPath();
    if (m.tool === 'box' && pts.length >= 2) {
      const [a, b] = [pts[0]!, pts[pts.length - 1]!];
      ctx.rect(
        Math.min(a[0], b[0]),
        Math.min(a[1], b[1]),
        Math.abs(b[0] - a[0]),
        Math.abs(b[1] - a[1]),
      );
      ctx.stroke();
    } else if (m.tool === 'arrow' && pts.length >= 2) {
      const [a, b] = [pts[0]!, pts[pts.length - 1]!];
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
      const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const head = line * 4;
      ctx.beginPath();
      ctx.moveTo(b[0], b[1]);
      ctx.lineTo(b[0] - head * Math.cos(angle - 0.45), b[1] - head * Math.sin(angle - 0.45));
      ctx.lineTo(b[0] - head * Math.cos(angle + 0.45), b[1] - head * Math.sin(angle + 0.45));
      ctx.closePath();
      ctx.fill();
    } else {
      pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
      ctx.stroke();
    }
    // The label sits just above the mark (inside the image when the mark touches the top).
    const b = markBounds(m);
    ctx.font = `600 ${font}px ui-sans-serif, system-ui, sans-serif`;
    const w = ctx.measureText(m.id).width + font * 0.6;
    const h = font * 1.4;
    const x = Math.min(Math.max(0, b.x0 * width), width - w);
    const y = b.y0 * height - h - line < 0 ? b.y0 * height + line : b.y0 * height - h - line;
    ctx.fillStyle = MARK_HEX[m.color];
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = m.color === 'yellow' ? '#1a1a1a' : '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(m.id, x + font * 0.3, y + h / 2);
  }
}

/**
 * The image with its marks drawn, as a PNG. Read from the file itself, never from the composer's thumbnail URL: that
 * one is released when the composer goes away (a new chat hides it while the chat starts).
 */
async function renderMarked(
  file: Blob,
  marks: readonly Mark[],
): Promise<{ blob: Blob; width: number; height: number }> {
  const src = URL.createObjectURL(file);
  try {
    return await drawOn(await loadImage(src), marks);
  } finally {
    URL.revokeObjectURL(src);
  }
}

/**
 * The marks of a Test Bench finding image as the API takes them: the marks, the image's pixels and the marked copy
 * (PNG; JPEG when the PNG would be over the 5 MB upload limit). No marks: nothing.
 */
export async function markedUpload(
  file: Blob,
  marks: readonly Mark[],
): Promise<{
  marks: ReturnType<typeof markJson>[];
  size: { width: number; height: number };
  markedBase64: string;
} | null> {
  if (marks.length === 0) return null;
  const src = URL.createObjectURL(file);
  try {
    const out = await drawOn(await loadImage(src), marks, (b) => b.size > UPLOAD_IMAGE_MAX_BYTES);
    return {
      marks: marks.map(markJson),
      size: { width: out.width, height: out.height },
      markedBase64: await toBase64(out.blob),
    };
  } finally {
    URL.revokeObjectURL(src);
  }
}

async function drawOn(
  img: HTMLImageElement,
  marks: readonly Mark[],
  /** The PNG is too big: draw a JPEG instead. */
  tooBig?: (png: Blob) => boolean,
): Promise<{ blob: Blob; width: number; height: number }> {
  const width = img.naturalWidth;
  const height = img.naturalHeight;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot draw the marks.');
  ctx.drawImage(img, 0, 0);
  drawMarks(ctx, marks, width, height);
  let blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
  if (blob && tooBig?.(blob))
    blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
  if (!blob) throw new Error('The marked image could not be made.');
  return { blob, width, height };
}

/**
 * The message as it is sent: every file, then a marked copy after each marked image, and the legend under the text.
 * Without marks it is `toAttachments` unchanged.
 */
export async function withMarks(
  text: string,
  files: readonly AttachFile[],
): Promise<{ text: string; attachments: CardStartAttachment[] }> {
  const attachments = await toAttachments(files);
  const lines: string[] = [];
  const out: CardStartAttachment[] = [];
  for (const [n, f] of files.entries()) {
    out.push(attachments[n]!);
    const marks = f.marks ?? [];
    if (marks.length === 0 || !f.file.type.startsWith('image/')) continue;
    const name = attachName(f.file, n);
    const marked = await renderMarked(f.file, marks);
    out.push({ name: markedName(name), dataBase64: await toBase64(marked.blob) });
    for (const m of marks) lines.push(legendLine(m, name, marked));
  }
  return { text: withLegend(text, lines), attachments: out };
}
