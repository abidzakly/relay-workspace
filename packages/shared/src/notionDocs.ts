import { z } from 'zod';
import { slugLabel, uniqueLabel } from './figmaLinks';

/**
 * Notion docs a person hands an agent (Start dialog, Bulk start, a chat), each with a label that text fields and the
 * session chat mention as `@notion:<label>`. A doc is picked from a search, or given as a Notion link or a page id.
 * Relay reads each with the Notion connection of Settings and saves it as markdown for the agent; the agent never gets
 * the Notion credential. A label left empty is made from the page title, else `notion-<n>`.
 */

/** Docs one brief or chat message may carry. */
export const NOTION_DOCS_MAX = 10;
export const NOTION_LABEL_MAX = 40;
export const NOTION_LABEL_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** `@notion:<label>` mentions the doc labelled so. */
export const NOTION_MENTION_PREFIX = 'notion:';

export const NotionDocLinkSchema = z.object({
  /** Dashed lowercase page id. */
  pageId: z.string().regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/),
  /** What the person pasted or the picker gave: a link or the id. */
  url: z.string().trim().min(1).max(2000),
  label: z.string().regex(NOTION_LABEL_RE),
  /** Made by Relay, not typed by the person. */
  auto: z.boolean().default(false),
});
export type NotionDocLink = z.infer<typeof NotionDocLinkSchema>;

export const NotionDocLinksSchema = z.array(NotionDocLinkSchema).max(NOTION_DOCS_MAX);

/** A Notion doc a cockpit session knows by label. */
export const SessionNotionDocSchema = z.object({
  label: z.string(),
  pageId: z.string(),
  title: z.string(),
  url: z.string(),
  auto: z.boolean(),
  /** Workspace-relative path of the saved markdown snapshot. */
  path: z.string().nullable().default(null),
});
export type SessionNotionDoc = z.infer<typeof SessionNotionDocSchema>;

/** One page of the Notion doc search. */
export interface NotionDocHit {
  pageId: string;
  title: string;
  url: string | null;
  /** Emoji icon, when the page has one. */
  icon: string | null;
  /** Where the page sits: a row of a database, under another page, or at the top of the workspace. */
  parent: 'database' | 'page' | 'workspace' | null;
  lastEditedAt: string | null;
}

/** What `/api/notion/docs/:id/title` answers. */
export interface NotionDocTitle {
  pageId: string;
  title: string;
  url: string | null;
}

const NOTION_HOST_RE = /^(?:[a-z0-9-]+\.)*notion\.(?:so|site|com)$/i;
const ID_RE =
  /(?<![0-9a-f])([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|[0-9a-f]{32})(?![0-9a-f])/gi;

/** A 32-hex or dashed id as the dashed lowercase form the Notion API returns, or null. */
export function normalizeNotionPageId(raw: string): string | null {
  const hex = raw.replace(/-/g, '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function lastId(text: string): string | null {
  let found: string | null = null;
  for (const m of text.matchAll(ID_RE)) found = m[1]!;
  return found ? normalizeNotionPageId(found) : null;
}

/**
 * The page a Notion link or a bare page id points at, or null. A database "peek" link (`?p=<id>`) gives the peeked
 * page. Whether the id is a page or a database is only known once Notion answers.
 */
export function parseNotionRef(text: string): { pageId: string } | null {
  const raw = text.trim().replace(/[.,;:!?*_~|}]+$/, '');
  if (!raw) return null;
  const bare = normalizeNotionPageId(raw);
  if (bare) return { pageId: bare };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || !NOTION_HOST_RE.test(url.hostname)) return null;
  const p = url.searchParams.get('p');
  const peek = p ? lastId(p) : null;
  if (peek) return { pageId: peek };
  const last = url.pathname.split('/').filter(Boolean).pop();
  if (!last) return null;
  let decoded = last;
  try {
    decoded = decodeURIComponent(last);
  } catch {
    /* keep raw */
  }
  const id = lastId(decoded);
  return id ? { pageId: id } : null;
}

/** Every Notion link in a text, in order, each page once. */
export function notionLinksIn(text: string): { url: string; pageId: string }[] {
  const out: { url: string; pageId: string }[] = [];
  for (const m of text.matchAll(
    /https?:\/\/(?:[a-z0-9-]+\.)*notion\.(?:so|site|com)\/[^\s<>"'`)\]]*/gi,
  )) {
    const url = m[0].replace(/[.,;:!?*_~|}]+$/, '');
    const r = parseNotionRef(url);
    if (r && !out.some((o) => o.pageId === r.pageId)) out.push({ url, pageId: r.pageId });
  }
  return out;
}

/** The first free `notion-<n>`. */
export function numberedNotionLabel(taken: Iterable<string>): string {
  const set = new Set(taken);
  for (let n = 1; ; n++) if (!set.has(`notion-${n}`)) return `notion-${n}`;
}

/** A label for a doc titled so: its slug, else `notion-<n>`, never one already taken. */
export function notionLabelFor(title: string | null | undefined, taken: readonly string[]): string {
  const slug = title ? slugLabel(title).slice(0, NOTION_LABEL_MAX).replace(/-+$/, '') : '';
  return slug ? uniqueLabel(slug, taken) : numberedNotionLabel(taken);
}

/** Every `@notion:<label>` in a text, in order, deduped (trailing sentence punctuation dropped). */
export function extractNotionMentions(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/(?:^|[\s([])@notion:([a-z0-9][a-z0-9-]*)/g)) {
    const l = m[1]!.replace(/-+$/, '');
    if (l && l.length <= NOTION_LABEL_MAX) out.add(l);
  }
  return [...out];
}

/** Replaces `@notion:<from>` with `@notion:<to>` (whole labels only). */
export function renameNotionMention(text: string, from: string, to: string): string {
  if (from === to) return text;
  const esc = from.replace(/[-]/g, '\\-');
  return text.replace(
    new RegExp(`(^|[\\s([])@notion:${esc}(?![a-z0-9-])`, 'g'),
    (_m, pre: string) => `${pre}@notion:${to}`,
  );
}

/** MCP server name of Relay's notion tools (`mcp__notion_docs__get_page`); not `notion`, which a user's own Notion server may use. */
export const NOTION_MCP_NAME = 'notion_docs';

/** Read-only tools: Relay never lets an agent change Notion through them. */
export const NOTION_READ_TOOLS = ['get_page', 'search_pages', 'list_docs'] as const;
export const NOTION_WRITE_TOOLS = [] as const;

/** What the host needs to give a session the notion tools: Relay's loopback address and the session's token. */
export const NotionToolsProfileSchema = z
  .object({
    url: z.string().regex(/^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/),
    token: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/),
    write: z.literal(false),
  })
  .strict();
export type NotionToolsProfile = z.infer<typeof NotionToolsProfileSchema>;

/**
 * The Notion connection of Settings as an agent session's environment (`NOTION_TOKEN`, `NOTION_DATA_SOURCE_ID`,
 * `NOTION_VERSION`), so command-line Notion tools on the machine (the user's `nts`) work in it. Only the session's
 * process gets it: it is never written to disk.
 */
export const NotionEnvSchema = z
  .object({
    token: z.string().min(1).max(2000),
    dataSourceId: z.string().max(200).optional(),
    version: z.string().max(40).optional(),
  })
  .strict();
export type NotionEnv = z.infer<typeof NotionEnvSchema>;

/** The environment variables of a `NotionEnv`. */
export function notionEnvVars(e: NotionEnv | null | undefined): Record<string, string> {
  if (!e?.token) return {};
  return {
    NOTION_TOKEN: e.token,
    ...(e.dataSourceId ? { NOTION_DATA_SOURCE_ID: e.dataSourceId } : {}),
    ...(e.version ? { NOTION_VERSION: e.version } : {}),
  };
}

/** Header the proxy MCP process sends with each call. */
export const NOTION_SESSION_TOKEN_HEADER = 'x-notion-session-token';
