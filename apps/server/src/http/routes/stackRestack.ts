import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AgentKindSchema, RepoIdSchema } from '@relay/shared';
import type { AppDb } from '../../db';
import { ActionError } from '../../services/actionError';
import type { CockpitWorkflowService } from '../../services/cockpit/workflow';
import { getRestackState, repoStackMembers } from '../../services/mrStack';
import type { StackRestackService } from '../../services/stackRestack';
import { parseWith, wrapAction } from '../errors';
import { wrapCockpit } from './cockpit';

/**
 * Stacked MRs whose parent moved (`stackRestack.ts`):
 *  - `GET/PUT /api/mrs/restack/settings`: the "restack automatically" switch (off until the user turns it on).
 *  - `POST /api/mrs/:repo/:iid/restack`: restack the children of parent `iid` (the Restack button).
 *  - `POST /api/mrs/:repo/:iid/restack/manual`: one step of resolving child `iid`'s restack by hand.
 *  - `POST /api/mrs/:repo/:iid/restack/ai`: an agent session that restacks child `iid` by hand (plan mode).
 */

const ParamsSchema = z.object({ repo: RepoIdSchema, iid: z.coerce.number().int().positive() });
const SettingsBody = z.object({ auto: z.boolean() }).strict();
const AiBody = z
  .object({ agent: AgentKindSchema.optional(), notes: z.string().max(20_000).optional() })
  .strict();
const FileSchema = z.string().min(1).max(1024);
const ManualBody = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start') }),
  z.object({ action: z.literal('status') }),
  z.object({ action: z.literal('continue') }),
  z.object({ action: z.literal('skip') }),
  z.object({ action: z.literal('abort') }),
  z.object({ action: z.literal('push') }),
  z.object({ action: z.literal('check') }),
  z.object({ action: z.literal('commitFix') }),
  z.object({ action: z.literal('show'), file: FileSchema }),
  z.object({ action: z.literal('resolved'), file: FileSchema }),
  z.object({ action: z.literal('take'), file: FileSchema, side: z.enum(['ours', 'theirs']) }),
  z.object({ action: z.literal('save'), file: FileSchema, content: z.string().max(900_000) }),
]);

export function registerStackRestackRoutes(
  app: FastifyInstance,
  deps: { service: StackRestackService; workflow: CockpitWorkflowService; store: AppDb },
): void {
  const run = <T>(fn: () => Promise<T> | T) => wrapAction(() => wrapCockpit(async () => fn()));

  app.get('/api/mrs/restack/settings', async () => ({ auto: deps.service.autoEnabled() }));

  app.put('/api/mrs/restack/settings', async (req) => {
    const { auto } = parseWith(SettingsBody, req.body);
    deps.service.setAutoEnabled(auto);
    return { auto };
  });

  app.post('/api/mrs/:repo/:iid/restack', async (req) => {
    const { repo, iid } = parseWith(ParamsSchema, req.params);
    return run(() => deps.service.restack(repo, iid, 'manual'));
  });

  /** "Resolve manually": one step of the restack of MR `iid` (start, take a side, save, continue, push, abort). */
  app.post('/api/mrs/:repo/:iid/restack/manual', async (req) => {
    const { repo, iid } = parseWith(ParamsSchema, req.params);
    const action = parseWith(ManualBody, req.body ?? {});
    return run(() => deps.service.manual(repo, iid, action));
  });

  app.post('/api/mrs/:repo/:iid/restack/ai', async (req) => {
    const { repo, iid } = parseWith(ParamsSchema, req.params);
    const { agent, notes } = parseWith(AiBody, req.body ?? {});
    return run(() => {
      const all = repoStackMembers(deps.store, repo);
      const child = all.find((m) => m.iid === iid);
      if (!child) throw new ActionError(404, 'mr_not_found', 'This MR is not open in the cache.');
      if (!child.headSha) {
        throw new ActionError(
          409,
          'no_head',
          'The head of this MR is not known yet: refresh it first.',
        );
      }
      const grandchildren = all
        .filter((m) => m.parentIid === iid)
        .map((m) => `!${m.iid} (${m.branch})`);
      const restack = child.parentMoved && !!child.parentBranch && !!child.parentBaseSha;
      if (!restack && child.parentIid !== null) {
        throw new ActionError(
          409,
          'stacked',
          `This MR is stacked on !${child.parentIid}: resolve conflicts on the bottom MR of the stack first, then restack.`,
        );
      }
      return deps.workflow.restackSession({
        repoId: repo,
        child: { iid: child.iid, branch: child.branch, tip: child.headSha },
        // Not a restack: resolve its conflicts with the target. A moved parent that merged: onto the target too.
        parent:
          !restack || child.parentMerged
            ? { iid: null, branch: child.targetBranch }
            : { iid: child.parentIid, branch: child.parentBranch! },
        oldBase: restack ? child.parentBaseSha : null,
        conflicts: getRestackState(repo, iid)?.conflicts ?? [],
        analyzerErrors: getRestackState(repo, iid)?.analysis?.errors ?? [],
        grandchildren,
        agent,
        notes,
      });
    });
  });
}
