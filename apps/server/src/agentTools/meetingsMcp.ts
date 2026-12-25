/**
 * `meetings` MCP server for an agent session: Relay's meetings tools (find people to invite, read the calendar, make a
 * Meet/Teams link, schedule with invitations), proxied through Relay. A stdio process started by the session (see
 * `writeAgentToolsMcpConfig` in services/cockpit/sessions.ts). Every request goes to Relay's
 * `/api/agent-tools/meetings/…` routes with the session's token; Relay holds the calendar credentials and decides which
 * tools this session may use. This process holds no state and no credentials.
 *
 * Env: MEETINGS_RELAY_URL (http://127.0.0.1:<port>), MEETINGS_SESSION_TOKEN.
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

const url = process.env.MEETINGS_RELAY_URL ?? '';
const token = process.env.MEETINGS_SESSION_TOKEN ?? '';
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url) || !token) {
  process.stderr.write(
    'meetings MCP: MEETINGS_RELAY_URL and MEETINGS_SESSION_TOKEN are required\n',
  );
  process.exit(1);
}

const base = `${url}/api/agent-tools/meetings`;

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      [MEETINGS_SESSION_TOKEN_HEADER]: token,
      [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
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
  "Relay's meetings: the user's calendars (main Google sign-in, extra Google/Microsoft accounts, Relay-only meetings) and the people they can invite.",
  'When the user names someone ("@budi", "Aisyah"), resolve them with find_people and use the exact e-mail it returns. If several match or none does, ask; never guess an address.',
  'Before schedule: call list_targets to see where it can be saved, then read the details back (title, start and end with time zone, guests, where, video call) and wait for a clear yes. schedule on an account sends real invitation e-mails.',
  'Times are ISO 8601 with an offset (2026-12-14T10:00:00+07:00). Use the time zone the tools report unless the user says another.',
  'To prepare the user for a meeting, find it with list_meetings, then call brief_meeting with its id: it gathers related MRs, Notion cards and notes from earlier meetings like it.',
  "To pick a time, call find_time with the length and the guests, offer its slots, and schedule the one the user picks. Say which guests' calendars could not be read.",
  'create_link and start_instant return a link; give it to the user. start_instant does not open anything by itself.',
].join('\n');

const server = new Server(
  { name: 'meetings', version: '1.0.0' },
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
