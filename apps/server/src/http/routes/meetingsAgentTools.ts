import type { FastifyInstance } from 'fastify';
import { MEETINGS_SESSION_TOKEN_HEADER } from '@relay/shared';
import { z } from 'zod';
import type { MeetingsAgentTools } from '../../services/calendar/meetingsAgentTools';
import { parseWith, wrapAction } from '../errors';

const CallBody = z
  .object({
    name: z.string().regex(/^[a-z_]{1,64}$/),
    arguments: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

/**
 * The agents' meetings tools (private listener; CSRF + Host checks apply):
 *  POST /api/agent-tools/meetings/list|call   the agent's proxy process, with its session token (loopback)
 */
export function registerMeetingsAgentToolRoutes(
  app: FastifyInstance,
  tools: MeetingsAgentTools,
): void {
  const sessionToken = (h: unknown) => (typeof h === 'string' ? h : undefined);
  app.post('/api/agent-tools/meetings/list', async (req) =>
    wrapAction(() => tools.list(sessionToken(req.headers[MEETINGS_SESSION_TOKEN_HEADER]))),
  );
  app.post('/api/agent-tools/meetings/call', async (req) => {
    const b = parseWith(CallBody, req.body);
    return wrapAction(() =>
      tools.call(sessionToken(req.headers[MEETINGS_SESSION_TOKEN_HEADER]), b.name, b.arguments),
    );
  });
}
