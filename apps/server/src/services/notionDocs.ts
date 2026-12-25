import { normalizeNotionPageId, type NotionDocHit, type NotionDocTitle } from '@relay/shared';
import { ActionError } from './actionError';
import type { HttpClient } from './httpClient';
import { blocksToMarkdown, type NotionAssetRef } from './notionMarkdown';
import { NotionApiError, type NotionBlock, type NotionService } from './notionService';
import { downloadNotionAssets, type DownloadedAsset } from './cockpit/cardContent';

/**
 * Notion docs handed to an agent on top of its card: searched, looked up by link or id, and read as markdown with the
 * Notion connection of Settings (sign-in or token). Pages only: a database link is refused, so the agent gets one
 * document, not a table. Sub-pages are listed by title and link, not read.
 */

/** How deep nested blocks (toggles, columns, lists) are followed. The page itself is read whole, block by block. */
const DOC_MAX_DEPTH = 12;
const ASSETS_MAX = 10;
const CACHE_TTL_MS = 10 * 60 * 1000;
const SEARCH_MAX = 25;

export interface NotionDocContent {
  pageId: string;
  title: string;
  url: string;
  markdown: string;
  truncated: boolean;
  assets: NotionAssetRef[];
  childPages: { pageId: string; title: string; url: string }[];
  lastEditedAt: string | null;
}

const rec = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

const pageUrl = (pageId: string) => `https://www.notion.so/${pageId.replace(/-/g, '')}`;

function titleOf(page: Record<string, unknown>): string {
  for (const v of Object.values(rec(page.properties))) {
    const p = rec(v);
    if (p.type !== 'title' || !Array.isArray(p.title)) continue;
    const t = p.title
      .map((s) => String(rec(s).plain_text ?? ''))
      .join('')
      .trim();
    if (t) return t;
  }
  return '';
}

function parentKind(page: Record<string, unknown>): NotionDocHit['parent'] {
  const t = rec(page.parent).type;
  if (t === 'database_id' || t === 'data_source_id') return 'database';
  if (t === 'page_id' || t === 'block_id') return 'page';
  if (t === 'workspace') return 'workspace';
  return null;
}

/** A Notion failure as a message the person can act on. `label` names the doc in the start dialog. */
export function notionDocError(e: unknown, label?: string): ActionError {
  const who = label ? `@notion:${label}` : 'This Notion page';
  if (e instanceof ActionError) return e;
  if (e instanceof NotionApiError) {
    if (e.kind === 'not_configured')
      return new ActionError(409, 'notion_not_connected', 'Connect Notion in Settings first.', {
        label,
      });
    if (e.kind === 'auth')
      return new ActionError(
        502,
        'notion_denied',
        'Notion refused the connection. Connect again in Settings.',
        { label },
      );
    if (e.kind === 'not_found' || e.kind === 'forbidden')
      return new ActionError(
        404,
        'notion_doc_unreadable',
        `${who} cannot be read: Notion cannot see it. Share it with Relay, or remove it.`,
        { label },
      );
    return new ActionError(
      502,
      'notion_doc_unreadable',
      `${who} could not be read (${e.kind}). Try again.`,
      { label },
    );
  }
  return new ActionError(
    502,
    'notion_doc_unreadable',
    `${who} could not be read: ${(e as Error).message}`,
    { label },
  );
}

export class NotionDocsService {
  private readonly cache = new Map<string, { at: number; value: NotionDocContent }>();
  private readonly now: () => number;

  constructor(private readonly d: { notion: NotionService; http: HttpClient; now?: () => number }) {
    this.now = d.now ?? Date.now;
  }

  /** Pages the connection can see whose title matches, most recently edited first. */
  async search(query: string): Promise<NotionDocHit[]> {
    const json = rec(
      await this.d.notion.request('POST', '/search', {
        query: query.trim(),
        filter: { property: 'object', value: 'page' },
        sort: { direction: 'descending', timestamp: 'last_edited_time' },
        page_size: SEARCH_MAX,
      }),
    );
    const out: NotionDocHit[] = [];
    for (const raw of Array.isArray(json.results) ? json.results : []) {
      const p = rec(raw);
      const id = str(p.id) ? normalizeNotionPageId(str(p.id)!) : null;
      if (!id || p.object !== 'page' || p.in_trash === true || p.archived === true) continue;
      const icon = rec(p.icon);
      out.push({
        pageId: id,
        title: titleOf(p),
        url: str(p.url),
        icon: icon.type === 'emoji' ? str(icon.emoji) : null,
        parent: parentKind(p),
        lastEditedAt: str(p.last_edited_time),
      });
    }
    return out;
  }

  /** The page's title, or why it cannot be used (not shared, a database, gone). */
  async title(pageId: string): Promise<NotionDocTitle> {
    const page = await this.page(pageId);
    return { pageId, title: titleOf(page), url: str(page.url) ?? pageUrl(pageId) };
  }

  /** The page body as markdown, its images and files, and its sub-pages. Cached per page edit. */
  async read(pageId: string, opts: { force?: boolean } = {}): Promise<NotionDocContent> {
    const page = await this.page(pageId);
    const edited = str(page.last_edited_time);
    const key = `${pageId}@${edited ?? ''}`;
    const hit = this.cache.get(key);
    if (!opts.force && hit && this.now() - hit.at < CACHE_TTL_MS) return hit.value;

    const own = await this.d.notion.readBlocksDeep(pageId, {
      maxBlocks: Infinity,
      maxDepth: DOC_MAX_DEPTH,
    });
    const md = blocksToMarkdown(own.blocks, {
      maxChars: Infinity,
      truncated: own.truncated,
    });
    const value: NotionDocContent = {
      pageId,
      title: titleOf(page),
      url: str(page.url) ?? pageUrl(pageId),
      markdown: md.markdown,
      truncated: md.truncated,
      assets: md.assets.slice(0, ASSETS_MAX),
      childPages: childPagesOf(own.blocks),
      lastEditedAt: edited,
    };
    for (const [k, v] of this.cache) if (this.now() - v.at >= CACHE_TTL_MS) this.cache.delete(k);
    this.cache.set(key, { at: this.now(), value });
    return value;
  }

  downloadAssets(
    doc: NotionDocContent,
    prefix: string,
  ): Promise<{ ok: DownloadedAsset[]; failed: { ref: NotionAssetRef; reason: string }[] }> {
    return downloadNotionAssets(this.d.http, doc.assets, prefix);
  }

  /** `GET /pages/:id`; a database id is told apart so the person gets the right hint. */
  private async page(pageId: string): Promise<Record<string, unknown>> {
    try {
      return rec(await this.d.notion.request('GET', `/pages/${encodeURIComponent(pageId)}`));
    } catch (e) {
      if (e instanceof NotionApiError && (e.kind === 'bad_request' || e.kind === 'not_found')) {
        const db = await this.d.notion
          .request('GET', `/databases/${encodeURIComponent(pageId)}`)
          .then(() => true)
          .catch(() => false);
        if (db) {
          throw new ActionError(
            400,
            'notion_doc_database',
            'This is a Notion database. Link one of its pages instead.',
          );
        }
      }
      throw e;
    }
  }
}

function childPagesOf(blocks: readonly NotionBlock[]): NotionDocContent['childPages'] {
  const out: NotionDocContent['childPages'] = [];
  for (const b of blocks) {
    if (b.type !== 'child_page') continue;
    const id = normalizeNotionPageId(b.id);
    if (!id) continue;
    const title = String(rec(b.child_page).title ?? '').trim() || '(untitled)';
    out.push({ pageId: id, title, url: pageUrl(id) });
  }
  return out;
}

/**
 * The snapshot the agent reads: title, source, the body, then the sub-pages it may open through the notion tools.
 * `assetFiles` maps `[image N]` / `[file N]` to the saved files.
 */
export function notionDocMarkdown(
  doc: NotionDocContent,
  label: string,
  assetFiles: readonly { ref: NotionAssetRef; path: string }[],
  failed: readonly string[],
): string {
  const lines = [
    `# ${doc.title || '(untitled Notion page)'}`,
    '',
    `Notion doc \`@notion:${label}\` · ${doc.url}${doc.lastEditedAt ? ` · last edited ${doc.lastEditedAt}` : ''}`,
    '',
    doc.markdown.trim() || '_(The page is empty.)_',
  ];
  if (doc.truncated)
    lines.push('', '_(Some blocks nested more than 12 levels deep were left out.)_');
  if (assetFiles.length || failed.length) {
    lines.push('', '## Attachments');
    for (const a of assetFiles) lines.push(`- [${a.ref.kind} ${a.ref.n}] → ${a.path}`);
    for (const f of failed) lines.push(`- ${f} (could not be downloaded)`);
  }
  if (doc.childPages.length) {
    lines.push('', '## Sub-pages (not included; open them with the notion tools if needed)');
    for (const c of doc.childPages) lines.push(`- ${c.title}: ${c.url}`);
  }
  return `${lines.join('\n')}\n`;
}
