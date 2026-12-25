import type { FastifyInstance } from 'fastify';
import { BranchNameSchema, RepoIdSchema } from '@relay/shared';
import { z } from 'zod';
import type { AppLogHelp } from '../../services/testBench/appLogHelp';
import { parseWith } from '../errors';

/** AI help on an app run's log (`services/testBench/appLogHelp.ts`). Private dashboard listener only. */

const SessionParams = z.object({ id: z.string().regex(/^[a-z0-9-]{8,64}$/) });
const Bench = z.object({ repo: RepoIdSchema, branch: BranchNameSchema });

export function registerAppLogRoutes(
  app: FastifyInstance,
  help: AppLogHelp,
  /** The cockpit routes' wrapper: action and host errors become HTTP errors. */
  run: <T>(fn: () => Promise<T>) => Promise<T>,
): void {
  // A failed run → the workspace's coding agent. From the Test Bench, its notice links back to the branch.
  app.post('/api/cockpit/sessions/:id/log-fix', async (req) => {
    const { id } = parseWith(SessionParams, req.params);
    const b = parseWith(z.object({ bench: Bench.optional() }).strict(), req.body ?? {});
    return run(() => help.fix(id, b.bench));
  });
  // Errors of an app that still runs → a finding draft for the tester to review (nothing is saved).
  app.post('/api/cockpit/sessions/:id/log-finding-draft', async (req) => {
    const { id } = parseWith(SessionParams, req.params);
    const b = parseWith(Bench.strict(), req.body);
    return run(() => help.draftFinding(id, b));
  });
  // Read-only (unlike GET /api/test-bench, it does not list the bench under "Continue testing").
  app.get('/api/cockpit/log-bench', async (req) => {
    const q = parseWith(Bench, req.query);
    return { card: help.hasCard(q) };
  });
  app.post('/api/cockpit/sessions/:id/rerun', async (req) => {
    const { id } = parseWith(SessionParams, req.params);
    return run(() => help.rerun(id));
  });
}
