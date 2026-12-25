/**
 * `test_bench` MCP server for an agent session: read-only Test Bench tools, proxied through Relay. A stdio process
 * started by the session (see `writeAgentToolsMcpConfig` in services/cockpit/sessions.ts). Every request goes to Relay's
 * `/api/agent-tools/test-bench/…` routes with the session's token; Relay answers only for a session tied to a bench.
 * This process holds no state and no credentials. (Not the AI tester's `bench` server, which drives the device.)
 *
 * Env: BENCH_RELAY_URL (http://127.0.0.1:<port>), BENCH_SESSION_TOKEN.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { CSRF_HEADER_NAME, CSRF_HEADER_VALUE, BENCH_SESSION_TOKEN_HEADER } from '@relay/shared';

const url = process.env.BENCH_RELAY_URL ?? '';
const token = process.env.BENCH_SESSION_TOKEN ?? '';
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url) || !token) {
  process.stderr.write('test_bench MCP: BENCH_RELAY_URL and BENCH_SESSION_TOKEN are required\n');
  process.exit(1);
}

const base = `${url}/api/agent-tools/test-bench`;

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      [BENCH_SESSION_TOKEN_HEADER]: token,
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
  "The Test Bench findings of this session's branch, read through Relay: list_findings for all of them, get_finding for one in full.",
  'These tools never change the bench. To close or log a finding, propose it as a finding-close / finding-add suggested action; the user applies it.',
].join('\n');

const server = new Server(
  { name: 'test_bench', version: '1.0.0' },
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
