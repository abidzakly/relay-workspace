import type { FastifyInstance } from 'fastify';
import { NOTION_SESSION_TOKEN_HEADER, normalizeNotionPageId } from '@relay/shared';
import { z } from 'zod';
import type { NotionAgentTools } from '../../services/notionAgentTools';
import { notionDocError, type NotionDocsService } from '../../services/notionDocs';
import { HttpError, parseWith, wrapAction } from '../errors';

const SearchQuery = z.object({ q: z.string().max(200).default('') });
const IdParams = z.object({ id: z.string().min(1).max(64) });
const CallBody = z
  .object({
    name: z.string().regex(/^[a-z_]{1,64}$/),
    arguments: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

/**
 * Notion docs for agents (private listener; CSRF + Host checks apply):
 *  GET  /api/notion/docs/search?q=          pages the Notion connection can see, for the picker
 *  GET  /api/notion/docs/:id/title          one page's title, or why it cannot be used (not shared, a database)
 *  POST /api/agent-tools/notion/list|call   the agent's proxy process, with its session token (loopback)
 */
export function registerNotionDocsRoutes(
  app: FastifyInstance,
  deps: { docs: NotionDocsService; tools: NotionAgentTools },
): void {
  const notion = <T>(fn: () => Promise<T>) =>
    wrapAction(async () => {
      try {
        return await fn();
      } catch (e) {
        throw notionDocError(e);
      }
    });

  app.get('/api/notion/docs/search', async (req) => {
    const { q } = parseWith(SearchQuery, req.query);
    return notion(async () => ({ items: await deps.docs.search(q) }));
  });

  app.get('/api/notion/docs/:id/title', async (req) => {
    const { id } = parseWith(IdParams, req.params);
    const pageId = normalizeNotionPageId(id);
    if (!pageId) throw new HttpError(400, 'bad_page_id', 'Not a Notion page id.');
    return notion(() => deps.docs.title(pageId));
  });

  const sessionToken = (h: unknown) => (typeof h === 'string' ? h : undefined);
  app.post('/api/agent-tools/notion/list', async (req) =>
    wrapAction(() => deps.tools.list(sessionToken(req.headers[NOTION_SESSION_TOKEN_HEADER]))),
  );
  app.post('/api/agent-tools/notion/call', async (req) => {
    const b = parseWith(CallBody, req.body);
    return wrapAction(() =>
      deps.tools.call(sessionToken(req.headers[NOTION_SESSION_TOKEN_HEADER]), b.name, b.arguments),
    );
  });
}
