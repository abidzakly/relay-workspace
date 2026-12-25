import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuditWriter } from '../../audit/auditLog';
import type { ConfigStore } from '../../config/store';
import {
  MENTION_ROOTS_MAX,
  MENTION_ROOTS_STATE,
  savedMentionRoots,
} from '../../services/cockpit/mentionRoots';
import { parseWith } from '../errors';

const BodySchema = z.object({
  /** Folders as typed (`~/Downloads`, `/`). Empty or null = back to the workspace roots. */
  roots: z.array(z.string().trim().min(1).max(1000)).max(MENTION_ROOTS_MAX).nullable(),
});

/**
 * `GET /api/settings/mention-roots` and `PUT` it: the folders whose files `@` mentions may list and read.
 * `defaults` are the workspace roots used when nothing is saved (null when they live on the host agent's Mac).
 */
export function registerMentionRootsRoutes(
  app: FastifyInstance,
  deps: { store: ConfigStore; audit: AuditWriter; defaults: readonly string[] | null },
): void {
  const read = () => savedMentionRoots((name) => deps.store.getState(name)) ?? null;
  app.get('/api/settings/mention-roots', async () => ({
    roots: read(),
    defaults: deps.defaults,
  }));
  app.put('/api/settings/mention-roots', async (req) => {
    const { roots } = parseWith(BodySchema, req.body);
    const before = read();
    const next = roots?.length ? [...new Set(roots)] : undefined;
    deps.store.setState(MENTION_ROOTS_STATE, next);
    deps.audit.write({
      actor: 'user',
      action: 'settings.update',
      targetType: 'settings',
      targetId: MENTION_ROOTS_STATE,
      before: { roots: before },
      after: { roots: next ?? null },
    });
    return { roots: read(), defaults: deps.defaults };
  });
}
