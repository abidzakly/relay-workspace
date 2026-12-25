import { z } from 'zod';

/** MCP server name of Relay's meetings tools in an agent session (`mcp__meetings__find_people`). */
export const MEETINGS_MCP_NAME = 'meetings';

/** Tools that only read: who to invite, what is on the calendar, where a meeting can be saved. */
export const MEETINGS_READ_TOOLS = [
  'find_people',
  'list_meetings',
  'brief_meeting',
  'find_time',
  'list_targets',
] as const;

/**
 * Tools that act: make a Meet/Teams link, open a call now, put a meeting on a calendar (real invitation e-mails go
 * out). Never pre-approved: Claude asks the user for each call; agents that cannot ask do not get them.
 */
export const MEETINGS_WRITE_TOOLS = ['create_link', 'start_instant', 'schedule'] as const;

export function meetingsToolIsWrite(name: string): boolean {
  return (MEETINGS_WRITE_TOOLS as readonly string[]).includes(name);
}

/** What the host needs to give a session the meetings tools: Relay's loopback address and the session's token. */
export const MeetingsToolsProfileSchema = z
  .object({
    url: z.string().regex(/^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/),
    token: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/),
    write: z.boolean(),
    /** The voice assistant's chat: the same token also opens Relay's own tools (`relayTools.ts`). */
    relay: z.boolean().optional(),
  })
  .strict();
export type MeetingsToolsProfile = z.infer<typeof MeetingsToolsProfileSchema>;

/** Header the proxy MCP process sends with each call. */
export const MEETINGS_SESSION_TOKEN_HEADER = 'x-meetings-session-token';
