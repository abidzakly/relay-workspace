/**
 * `notion_docs` MCP server for an agent session: read-only Notion tools, proxied through Relay. A stdio process started
 * by the session (see `writeAgentToolsMcpConfig` in services/cockpit/sessions.ts). Every request goes to Relay's
 * `/api/agent-tools/notion/…` routes with the session's token; Relay holds the Notion connection and answers only for a
 * session that has a Notion doc. This process holds no state and no credentials.
 *
 * Env: NOTION_RELAY_URL (http://127.0.0.1:<port>), NOTION_SESSION_TOKEN.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { CSRF_HEADER_NAME, CSRF_HEADER_VALUE, NOTION_SESSION_TOKEN_HEADER } from '@relay/shared';

const url = process.env.NOTION_RELAY_URL ?? '';
const token = process.env.NOTION_SESSION_TOKEN ?? '';
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url) || !token) {
  process.stderr.write('notion MCP: NOTION_RELAY_URL and NOTION_SESSION_TOKEN are required\n');
  process.exit(1);
}

const base = `${url}/api/agent-tools/notion`;

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      [NOTION_SESSION_TOKEN_HEADER]: token,
      [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text;
    try {
      msg = (JSON.parse(text) as { message?: string }).message ?? msg;
    } catch {
      /* not JSON */
    }
    throw new Error(`Relay refused (${res.status}): ${msg.slice(0, 500)}`);
  }
  return JSON.parse(text) as T;
}

const INSTRUCTIONS = [
  'Read-only Notion docs the user handed this session, read through Relay with their Notion connection.',
  'Each doc has a label (@notion:<label>) and a markdown snapshot in the workspace: read the snapshot first; list_docs gives the paths.',
  'The snapshot holds the whole page. Search it (grep) for the part you need instead of reading it again through the tools.',
  'Use get_page to read a doc live, or a sub-page or a page it links to. A long page comes in parts: its answer lists the headings with their offsets; pass section (a heading) or offset to read the part you need. search_pages finds other pages by title. These tools never change Notion.',
].join('\n');

const server = new Server(
  { name: 'notion_docs', version: '1.0.0' },
  { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  const r = await post<{ tools: Tool[] }>('/list', {});
  return { tools: r.tools };
});

server.setRequestHandler(CallToolRequestSchema, async (req): Promise<CallToolResult> => {
  try {
    return await post<CallToolResult>('/call', {
      name: req.params.name,
      arguments: req.params.arguments ?? {},
    });
  } catch (e) {
    return { content: [{ type: 'text', text: (e as Error).message }], isError: true };
  }
});

await server.connect(new StdioServerTransport());
