import type { FastifyInstance } from 'fastify';
import { MEETINGS_SESSION_TOKEN_HEADER } from '@relay/shared';
import { z } from 'zod';
import type { RelayAgentTools } from '../../services/relayAgentTools';
import { parseWith, wrapAction } from '../errors';

const CallBody = z
  .object({
    name: z.string().regex(/^[a-z_]{1,64}$/),
    arguments: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

/**
 * Relay's own tools for the voice assistant's chat (private listener; CSRF + Host checks apply):
 *  POST /api/agent-tools/relay/list|call   the agent's proxy process, with its session token (loopback)
 */
export function registerRelayAgentToolRoutes(app: FastifyInstance, tools: RelayAgentTools): void {
  const token = (h: unknown) => (typeof h === 'string' ? h : undefined);
  app.post('/api/agent-tools/relay/list', async (req) =>
    wrapAction(() => tools.list(token(req.headers[MEETINGS_SESSION_TOKEN_HEADER]))),
  );
  app.post('/api/agent-tools/relay/call', async (req) => {
    const b = parseWith(CallBody, req.body);
    return wrapAction(() =>
      tools.call(token(req.headers[MEETINGS_SESSION_TOKEN_HEADER]), b.name, b.arguments),
    );
  });
}
