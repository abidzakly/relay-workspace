import { z } from 'zod';

/**
 * Figma node links a person hands an agent (Start dialog, Make more changes, a Test Bench finding), each with a label
 * that text fields and the session chat mention as `@figma:<label>`. A label the person leaves empty is made without AI:
 * the node's name as the Figma MCP bridge reports it, or `figma-<n>`. Once given, a label stays, so mentions keep
 * pointing at the same node. Every read of a node goes through the bridge, never the Figma REST API.
 */

/** Links one brief or finding may carry. */
export const FIGMA_LINKS_MAX = 6;
export const FIGMA_LABEL_MAX = 40;
export const FIGMA_LABEL_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** `@figma:<label>` mentions the node labelled so. */
export const FIGMA_MENTION_PREFIX = 'figma:';

export const FigmaLinkSchema = z.object({
  url: z.string().trim().min(1).max(2000),
  label: z.string().regex(FIGMA_LABEL_RE),
  /** Made by Relay, not typed by the person. */
  auto: z.boolean().default(false),
});
export type FigmaLink = z.infer<typeof FigmaLinkSchema>;

export const FigmaLinksSchema = z.array(FigmaLinkSchema).max(FIGMA_LINKS_MAX);

/** A Figma node a cockpit session knows by label (from its start, or a finding sent to it). */
export const SessionFigmaLinkSchema = z.object({
  label: z.string(),
  url: z.string(),
  fileKey: z.string(),
  nodeId: z.string(),
  auto: z.boolean(),
});
export type SessionFigmaLink = z.infer<typeof SessionFigmaLinkSchema>;

/** `Login Screen / v2` -> `login-screen-v2`; empty when nothing usable is left. */
export function slugLabel(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, FIGMA_LABEL_MAX)
    .replace(/-+$/, '');
}

/** `label`, or `label-2`, `label-3`… when it is taken. */
export function uniqueLabel(label: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  if (!set.has(label)) return label;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const next = `${label.slice(0, FIGMA_LABEL_MAX - suffix.length).replace(/-+$/, '')}${suffix}`;
    if (!set.has(next)) return next;
  }
}

/** The first free `figma-<n>`. */
export function numberedLabel(taken: Iterable<string>): string {
  const set = new Set(taken);
  for (let n = 1; ; n++) if (!set.has(`figma-${n}`)) return `figma-${n}`;
}

/** Every `@figma:<label>` in a text, in order, deduped (trailing sentence punctuation dropped). */
export function extractFigmaMentions(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/(?:^|[\s([])@figma:([a-z0-9][a-z0-9-]*)/g)) {
    const l = m[1]!.replace(/-+$/, '');
    if (l && l.length <= FIGMA_LABEL_MAX) out.add(l);
  }
  return [...out];
}

/** Replaces `@figma:<from>` with `@figma:<to>` (whole labels only). */
export function renameFigmaMention(text: string, from: string, to: string): string {
  if (from === to) return text;
  const esc = from.replace(/[-]/g, '\\-');
  return text.replace(
    new RegExp(`(^|[\\s([])@figma:${esc}(?![a-z0-9-])`, 'g'),
    (_m, pre: string) => `${pre}@figma:${to}`,
  );
}

/**
 * Links from the old newline-separated `figmaUrl` form, numbered `figma-<n>`: drafts and queued starts saved before
 * labels existed.
 */
export function figmaLinksFromText(text: string | null | undefined): FigmaLink[] {
  const out: FigmaLink[] = [];
  for (const url of (text ?? '').split(/\s+/).filter(Boolean)) {
    if (out.length >= FIGMA_LINKS_MAX) break;
    if (out.some((l) => l.url === url)) continue;
    out.push({ url, label: numberedLabel(out.map((l) => l.label)), auto: true });
  }
  return out;
}
