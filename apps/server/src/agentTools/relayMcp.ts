/**
 * `relay` MCP server for the voice assistant's chat: Relay's own lookups (merge requests, branches, board cards,
 * builds, devices, chats) and two safe actions (boot an emulator, run a branch). A stdio process started by
 * the session (see `agentToolsServers` in services/cockpit/sessions.ts). Every request goes to Relay's
 * `/api/agent-tools/relay/…` routes with the session's token; Relay decides what this session may call. It holds no
 * state and no credentials.
 *
 * Env: RELAY_RELAY_URL (http://127.0.0.1:<port>), RELAY_SESSION_TOKEN.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { CSRF_HEADER_NAME, CSRF_HEADER_VALUE, MEETINGS_SESSION_TOKEN_HEADER } from '@relay/shared';

const url = process.env.RELAY_RELAY_URL ?? '';
const token = process.env.RELAY_SESSION_TOKEN ?? '';
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url) || !token) {
  process.stderr.write('relay MCP: RELAY_RELAY_URL and RELAY_SESSION_TOKEN are required\n');
  process.exit(1);
}

const base = `${url}/api/agent-tools/relay`;

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      [MEETINGS_SESSION_TOKEN_HEADER]: token,
      [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(150_000),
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
  "Relay's own data, read through Relay: the user's merge requests, branches, board cards, builds, devices and Cockpit chats.",
  'Look things up with these tools instead of guessing. Names the user says ("Mas Budi") are usually part of a username: pass them as `person`.',
  'emulator_boot and branch_run are safe to call when the user asked for them (they only start an emulator and run an app). For branch_run, find the exact branch with branches_recent first.',
  'Answers are spoken: report the result in one or two short sentences, with numbers and names, never lists of ids or URLs.',
].join('\n');

const server = new Server(
  { name: 'relay', version: '1.0.0' },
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
