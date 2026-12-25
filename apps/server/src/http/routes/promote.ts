import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  PickPredictRequestSchema,
  PickResolveRequestSchema,
  LaneQuerySchema,
  LaneSchema,
  MergeStartRequestSchema,
  PickStartRequestSchema,
  ReleaseStartRequestBodySchema,
  ShipRequestSchema,
  PromoteConfigSchema,
  RepoIdSchema,
} from '@relay/shared';
import type { PickRunner } from '../../services/promote/pickRunner';
import type { PromoteService } from '../../services/promote/promoteService';
import { parseWith, wrapAction as wrap } from '../errors';

const RepoParams = z.object({ repo: RepoIdSchema });
const FileQuery = z.object({
  path: z.string().min(1).max(1024),
  lane: LaneSchema.default('preprod'),
});
const ChainQuery = z.object({
  fresh: z.enum(['1', 'true']).optional(),
  lane: LaneSchema.default('preprod'),
});

/**
 * Promote (main -> pre-prod, pre-prod -> prod) of a configured repo. Private listener only; CSRF header + Host/Origin checks apply.
 *  - GET /api/promote/:repo              ?fresh=1  the chain: versions, newest tag and its deploys, MRs not on target
 *  - GET /api/promote/:repo/config                 the settings (detected until saved)
 *  - PUT /api/promote/:repo/config       PromoteConfig   saved locally, audited; nothing is sent to GitLab
 */
export function registerPromoteRoutes(
  app: FastifyInstance,
  deps: { promote: PromoteService; runner: PickRunner },
): void {
  const { promote, runner } = deps;

  // The pick run, per lane (`?lane=preprod|prod`, default pre-prod). POST /run is the user's click on Pick (the
  // confirmation for the whole run: push and MR are audited and dry-run aware). Resolve settles a paused conflict.
  app.get('/api/promote/:repo/run', async (req) => {
    const { repo } = parseWith(RepoParams, req.params);
    const { lane } = parseWith(LaneQuerySchema, req.query);
    return wrap(async () => ({ run: runner.current(repo, lane) }));
  });
  app.post('/api/promote/:repo/run', async (req) => {
    const { repo } = parseWith(RepoParams, req.params);
    const { lane } = parseWith(LaneQuerySchema, req.query);
    const body = parseWith(PickStartRequestSchema, req.body);
    return wrap(async () => ({
      run: await runner.start(repo, body.iids, 'pick', body.version, lane),
    }));
  });
  // A web release (create-release-mr.sh): the next release version, an MR into pre-prod.
  app.post('/api/promote/:repo/release', async (req) => {
    const { repo } = parseWith(RepoParams, req.params);
    const body = parseWith(ReleaseStartRequestBodySchema, req.body ?? {});
    return wrap(async () => ({ run: await runner.startRelease(repo, body.version) }));
  });
  // Pre-prod to prod as a whole: branch from pre-prod, version, MR into prod.
  app.post('/api/promote/:repo/promote-merge', async (req) => {
    const { repo } = parseWith(RepoParams, req.params);
    const body = parseWith(MergeStartRequestSchema, req.body ?? {});
    return wrap(async () => ({ run: await runner.startMerge(repo, body.version) }));
  });
  // The person's click on "Merge now" for the run's MR.
  app.post('/api/promote/:repo/run/merge', async (req) => {
    const { repo } = parseWith(RepoParams, req.params);
    const { lane } = parseWith(LaneQuerySchema, req.query);
    return wrap(async () => ({ run: await runner.mergeMr(repo, lane) }));
  });
  // The target branch's newest commit, which a pipeline or build starts from.
  app.get('/api/promote/:repo/run/head', async (req) => {
    const { repo } = parseWith(RepoParams, req.params);
    const { lane } = parseWith(LaneQuerySchema, req.query);
    return wrap(async () => ({ head: await runner.head(repo, lane) }));
  });
  // Run the pipeline (web) or start a build (mobile) on that commit.
  app.post('/api/promote/:repo/run/ship', async (req) => {
    const { repo } = parseWith(RepoParams, req.params);
    const { lane } = parseWith(LaneQuerySchema, req.query);
    const body = parseWith(ShipRequestSchema, req.body);
    return wrap(async () => ({ run: await runner.shipIt(repo, lane, body) }));
  });
  app.post('/api/promote/:repo/run/resolve', async (req) => {
    const { repo } = parseWith(RepoParams, req.params);
    const { lane } = parseWith(LaneQuerySchema, req.query);
    const body = parseWith(PickResolveRequestSchema, req.body);
    return wrap(() => runner.resolve(repo, body, lane));
  });
  app.get('/api/promote/:repo/run/file', async (req) => {
    const { repo } = parseWith(RepoParams, req.params);
    const { path, lane } = parseWith(FileQuery, req.query);
    return wrap(() => runner.show(repo, path, lane));
  });
  app.post('/api/promote/:repo/run/dismiss', async (req) => {
    const { repo } = parseWith(RepoParams, req.params);
    const { lane } = parseWith(LaneQuerySchema, req.query);
    return wrap(async () => ({ run: await runner.dismiss(repo, lane) }));
  });
  app.post('/api/promote/:repo/predict', async (req) => {
    const { repo } = parseWith(RepoParams, req.params);
    const { lane } = parseWith(LaneQuerySchema, req.query);
    const body = parseWith(PickPredictRequestSchema, req.body);
    return wrap(async () => ({ items: await runner.predict(repo, body.iids, lane) }));
  });

  app.get('/api/promote/:repo', async (req) => {
    const { repo } = parseWith(RepoParams, req.params);
    const { fresh, lane } = parseWith(ChainQuery, req.query);
    return wrap(() => promote.chain(repo, fresh !== undefined, lane));
  });

  app.get('/api/promote/:repo/config', async (req) => {
    const { repo } = parseWith(RepoParams, req.params);
    return wrap(() => promote.config(repo));
  });

  app.put('/api/promote/:repo/config', async (req) => {
    const { repo } = parseWith(RepoParams, req.params);
    const body = parseWith(PromoteConfigSchema, req.body);
    return wrap(async () => promote.save(repo, body));
  });
}
