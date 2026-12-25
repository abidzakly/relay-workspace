import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import { parseNotionRef, type NotionToolsProfile } from '@relay/shared';
import { z } from 'zod';
import { AgentToolGrants, type GrantPersistence } from './agentToolGrants';
import type { SessionNotionDocs } from './cockpit/sessionNotion';
import { notionDocError, notionDocMarkdown, type NotionDocsService } from './notionDocs';
import { PAGE_PART_CHARS, pageMarkdown } from './notionPaging';

/**
 * The read-only notion tools as one agent session sees them. Every Claude session gets a token while Notion is
 * connected (the MCP servers of a session are fixed when it starts), but the tools answer only once the session has a
 * Notion doc: from its Start dialog or attached in its chat. The Notion credential stays in Relay.
 */

const TOOLS: Tool[] = [
  {
    name: 'list_docs',
    description:
      'The Notion docs the user gave this session: label (mention as @notion:<label>), title, link, and the path of the markdown snapshot Relay saved in the workspace.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_page',
    description: `A Notion page as markdown, read live and whole: one of the docs (by @notion:<label>), a sub-page or linked page (by Notion link or page id). Pages only, not databases. Images are listed, not downloaded. A page longer than ${PAGE_PART_CHARS} chars comes in parts: the answer starts with its headings and their offsets and ends with the offset of the next part. Pass section to read one heading and what sits under it.`,
    inputSchema: {
      type: 'object',
      properties: {
        page: {
          type: 'string',
          description: 'A @notion:<label>, a Notion page link, or a page id.',
        },
        section: {
          type: 'string',
          description: 'Optional: a heading of the page (case-insensitive, part of it is enough).',
        },
        offset: {
          type: 'number',
          description:
            'Optional: the char offset to read from, as the contents or the "More" line give it.',
        },
      },
      required: ['page'],
    },
  },
  {
    name: 'search_pages',
    description:
      'Notion pages Relay can see whose title matches the query, most recently edited first. Use get_page to read one.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'Words of the page title.' } },
      required: ['query'],
    },
  },
];

const PageArgs = z.object({
  page: z.string().trim().min(1).max(2000),
  section: z.string().trim().max(300).optional(),
  offset: z.number().int().min(0).optional(),
});
const SearchArgs = z.object({ query: z.string().trim().max(200) });

const text = (t: string, isError = false): CallToolResult => ({
  content: [{ type: 'text', text: t }],
  ...(isError ? { isError: true } : {}),
});

export class NotionAgentTools {
  private readonly grants: AgentToolGrants;

  constructor(
    private readonly d: {
      docs: NotionDocsService;
      sessionDocs: SessionNotionDocs;
      /** Whether Settings has a Notion connection (sign-in or token). */
      connected: () => boolean;
      relayUrl: string;
      liveSessions: () => Promise<string[]>;
      persist?: GrantPersistence;
      now?: () => number;
    },
  ) {
    this.grants = new AgentToolGrants(d);
  }

  /** The tools for a new session, or null when Notion is not connected (the session starts without). */
  profileFor(): NotionToolsProfile | null {
    if (!this.d.connected()) return null;
    return { url: this.d.relayUrl, token: this.grants.issue(false), write: false };
  }

  bind(token: string, sessionId: string): void {
    this.grants.bind(token, sessionId);
  }

  revoke(token: string): void {
    this.grants.revoke(token);
  }

  async list(token: string | undefined): Promise<{ tools: Tool[] }> {
    await this.grants.check(token);
    return { tools: TOOLS };
  }

  async call(
    token: string | undefined,
    name: string,
    args: Record<string, unknown>,
  ): Promise<CallToolResult> {
    const g = await this.grants.check(token);
    const docs = g.sessionId ? this.d.sessionDocs.get(g.sessionId) : [];
    if (docs.length === 0) {
      return text(
        'This session has no Notion doc yet, so the notion tools are off. Ask the user to attach one (the Notion button of the chat, or a Notion link pasted there).',
        true,
      );
    }
    try {
      if (name === 'list_docs') {
        return text(
          JSON.stringify(
            docs.map((d) => ({
              label: `@notion:${d.label}`,
              title: d.title,
              url: d.url,
              file: d.path,
            })),
            null,
            2,
          ),
        );
      }
      if (name === 'get_page') {
        const { page, section, offset } = PageArgs.parse(args);
        const label = /^@?notion:([a-z0-9-]+)$/.exec(page)?.[1];
        const known = label ? docs.find((d) => d.label === label) : null;
        if (label && !known) {
          return text(
            `No doc is labelled @notion:${label} here. Known: ${docs.map((d) => `@notion:${d.label}`).join(', ')}.`,
            true,
          );
        }
        const pageId = known?.pageId ?? parseNotionRef(page)?.pageId;
        if (!pageId)
          return text('That is not a Notion page link, page id or @notion: label.', true);
        const doc = await this.d.docs.read(pageId);
        const shown = known?.label ?? 'page';
        const paged = pageMarkdown(notionDocMarkdown(doc, shown, [], []), { section, offset });
        return paged.ok ? text(paged.text) : text(paged.error, true);
      }
      if (name === 'search_pages') {
        const { query } = SearchArgs.parse(args);
        const hits = await this.d.docs.search(query);
        return text(
          JSON.stringify(
            hits.map((h) => ({ title: h.title, url: h.url, pageId: h.pageId })),
            null,
            2,
          ),
        );
      }
      return text(`${name} is not a notion tool.`, true);
    } catch (e) {
      if (e instanceof z.ZodError)
        return text(`Bad arguments: ${e.issues[0]?.message ?? ''}`, true);
      return text(notionDocError(e).message, true);
    }
  }
}
