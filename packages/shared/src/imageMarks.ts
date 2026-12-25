import { z } from 'zod';

/**
 * Marks drawn on an image (box, arrow or pen) so an agent knows where to look. Each mark has its own `@`-mentionable
 * name ("merah-1", "red-2"). Shared by the Cockpit composer (marks sent with a message) and Test Bench findings (marks
 * kept on a finding's image), so both write the same legend.
 */

export const MARK_COLORS = ['red', 'yellow', 'blue', 'green'] as const;
export type MarkColor = (typeof MARK_COLORS)[number];
export const MARK_TOOLS = ['box', 'arrow', 'pen'] as const;
export type MarkTool = (typeof MARK_TOOLS)[number];

export interface Mark {
  /** Its mention name: the colour word in the UI language and a number, e.g. `merah-1`. */
  id: string;
  color: MarkColor;
  tool: MarkTool;
  /** On the image, 0..1 of its width and height. A box and an arrow have two points (start, end). */
  points: readonly (readonly [number, number])[];
}

/** Marks on one image at most (a finding image keeps them). */
export const MARKS_PER_IMAGE_MAX = 40;

const unit = z.number().min(0).max(1);
export const MarkSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(40)
    .regex(/^[\p{L}\p{N}_.-]+$/u),
  color: z.enum(MARK_COLORS),
  tool: z.enum(MARK_TOOLS),
  points: z
    .array(z.tuple([unit, unit]))
    .min(1)
    .max(2_000),
});

/** A mark as JSON wants it (the readonly points copied). */
export const markJson = (m: Mark): z.infer<typeof MarkSchema> => ({
  id: m.id,
  color: m.color,
  tool: m.tool,
  points: m.points.map((p) => [p[0], p[1]] as [number, number]),
});

/** A file name as an `@` token: anything but word characters, dots and dashes becomes a dash. */
export const markToken = (name: string): string => name.replace(/[^\w.-]/g, '-');

/** The box around a mark, 0..1. */
export function markBounds(m: Mark): { x0: number; y0: number; x1: number; y1: number } {
  const xs = m.points.map((p) => p[0]);
  const ys = m.points.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** `shot.png` → `shot-marked.png`. */
export const markedName = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return `${dot > 0 ? name.slice(0, dot) : name}-marked.png`;
};

/** One line per mark, for the agent. `size`: the image's pixels, so the area is given in pixels. */
export function legendLine(
  m: Mark,
  image: string,
  size: { width: number; height: number },
): string {
  const b = markBounds(m);
  const px = (v: number, of: number) => Math.round(v * of);
  const shape = m.tool === 'box' ? 'box' : m.tool === 'arrow' ? 'arrow' : 'freehand stroke';
  return `- @${markToken(m.id)}: ${m.color} ${shape} on @${markToken(image)}, x ${px(b.x0, size.width)}–${px(b.x1, size.width)}, y ${px(b.y0, size.height)}–${px(b.y1, size.height)} of ${size.width}×${size.height} px; labelled "${m.id}" in @${markToken(markedName(image))}`;
}
