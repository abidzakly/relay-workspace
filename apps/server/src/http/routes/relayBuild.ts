import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuditWriter } from '../../audit/auditLog';
import type { RelayBuildService } from '../../services/relayBuild/service';
import { parseWith, wrapAction } from '../errors';

const JobId = z.string().regex(/^[0-9A-Za-z-]{8,80}$/);
const StatusQuery = z.object({ fresh: z.enum(['1']).optional() });
const ProgressParams = z.object({ id: JobId });
const ProgressQuery = z.object({ from: z.coerce.number().int().min(0).default(0) });
const RestartBody = z
  .object({ force: z.boolean().default(false), install: z.boolean().default(false) })
  .strict();
const FixBody = z.object({ id: JobId }).strict();

/**
 * "Rebuild Relay": `GET /api/relay-build` says whether the running Relay is behind its checkout;
 * `POST /api/relay-build/rebuild` rebuilds the dashboard image through the host agent, `GET …/rebuild/:id` follows it,
 * `POST …/restart-agent` restarts the host agent, `POST …/fix` opens an agent session on a failed rebuild.
 */
export function registerRelayBuildRoutes(
  app: FastifyInstance,
  deps: { relayBuild: RelayBuildService; audit: AuditWriter },
): void {
  const { relayBuild, audit } = deps;

  app.get('/api/relay-build', async (req) => {
    const q = parseWith(StatusQuery, req.query);
    return relayBuild.status(q.fresh === '1');
  });

  app.post('/api/relay-build/rebuild', async () =>
    wrapAction(async () => {
      const before = await relayBuild.status();
      const r = await relayBuild.rebuild();
      audit.write({
        actor: 'user',
        action: 'relay.rebuild',
        targetType: 'relay',
        targetId: r.id,
        before: { commit: before.built?.commit ?? null },
        after: { commit: before.source?.commit ?? null, branch: before.source?.branch ?? null },
      });
      return r;
    }),
  );

  app.get('/api/relay-build/rebuild/:id', async (req) => {
    const { id } = parseWith(ProgressParams, req.params);
    const { from } = parseWith(ProgressQuery, req.query);
    return wrapAction(() => relayBuild.progress(id, from));
  });

  app.post('/api/relay-build/restart-agent', async (req) => {
    const b = parseWith(RestartBody, req.body ?? {});
    return wrapAction(async () => {
      const r = await relayBuild.restartAgent(b);
      audit.write({
        actor: 'user',
        action: 'relay.restart_agent',
        targetType: 'relay',
        targetId: 'host-agent',
        before: null,
        after: b,
      });
      return r;
    });
  });

  app.post('/api/relay-build/fix', async (req) => {
    const { id } = parseWith(FixBody, req.body);
    return wrapAction(async () => {
      const r = await relayBuild.fixWithAi(id);
      audit.write({
        actor: 'user',
        action: 'relay.rebuild_fix',
        targetType: 'relay',
        targetId: id,
        before: null,
        after: { sessionId: r.sessionId },
      });
      return r;
    });
  });
}
