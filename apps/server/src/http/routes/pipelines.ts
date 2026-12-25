import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { CiPlayJobRequestSchema, CiRunPipelineRequestSchema, RepoIdSchema } from '@relay/shared';
import type { CiService } from '../../services/ciService';
import { parseWith, wrapAction as wrap } from '../errors';

const RepoParams = z.object({ repo: RepoIdSchema });
const PipelineParams = z.object({ repo: RepoIdSchema, id: z.coerce.number().int().positive() });
const JobParams = z.object({ repo: RepoIdSchema, jobId: z.coerce.number().int().positive() });
const ListQuery = z.object({
  ref: z.string().min(1).max(255).optional(),
  scope: z.enum(['running', 'pending', 'finished', 'branches', 'tags']).optional(),
});
const RefsQuery = z.object({ q: z.string().max(100).optional() });
const TraceQuery = z.object({ offset: z.coerce.number().int().nonnegative().default(0) });

/**
 * GitLab CI/CD of a configured repo. Private listener only; CSRF header + Host/Origin checks apply to every POST.
 * Each POST handler IS the user's explicit action (`confirmed` is set inside the service), dry-run aware and audited.
 *  - GET  /api/pipelines/:repo                      ?ref&scope  recent pipelines
 *  - GET  /api/pipelines/:repo/refs                 ?q          branches and tags to run on
 *  - GET  /api/pipelines/:repo/:id                              one pipeline, its stages and jobs (watched a while)
 *  - GET  /api/pipelines/:repo/:id/estimates                    median job durations on its ref (for progress)
 *  - GET  /api/pipelines/:repo/jobs/:jobId/trace    ?offset     a job's log from `offset`
 *  - POST /api/pipelines/:repo/run                  { ref, variables }
 *  - POST /api/pipelines/:repo/:id/retry | /cancel
 *  - POST /api/pipelines/:repo/jobs/:jobId/play     { variables }
 *  - POST /api/pipelines/:repo/jobs/:jobId/retry | /cancel
 */
export function registerPipelineRoutes(app: FastifyInstance, deps: { ci: CiService }): void {
  const { ci } = deps;

  app.get('/api/pipelines/:repo', async (req) => {
    const { repo } = parseWith(RepoParams, req.params);
    const q = parseWith(ListQuery, req.query);
    return wrap(async () => ({
      items: await ci.listPipelines(repo, {
        ...(q.ref ? { ref: q.ref } : {}),
        ...(q.scope ? { scope: q.scope } : {}),
      }),
    }));
  });

  app.get('/api/pipelines/:repo/refs', async (req) => {
    const { repo } = parseWith(RepoParams, req.params);
    const { q } = parseWith(RefsQuery, req.query);
    return wrap(() => ci.refs(repo, q));
  });

  app.get('/api/pipelines/:repo/jobs/:jobId/trace', async (req) => {
    const { repo, jobId } = parseWith(JobParams, req.params);
    const { offset } = parseWith(TraceQuery, req.query);
    return wrap(() => ci.trace(repo, jobId, offset));
  });

  app.get('/api/pipelines/:repo/:id/estimates', async (req) => {
    const { repo, id } = parseWith(PipelineParams, req.params);
    return wrap(() => ci.estimates(repo, id));
  });

  app.get('/api/pipelines/:repo/:id', async (req) => {
    const { repo, id } = parseWith(PipelineParams, req.params);
    return wrap(() => ci.pipeline(repo, id));
  });

  app.post('/api/pipelines/:repo/run', async (req) => {
    const { repo } = parseWith(RepoParams, req.params);
    const body = parseWith(CiRunPipelineRequestSchema, req.body ?? {});
    return wrap(() => ci.runPipeline(repo, body.ref, body.variables));
  });

  app.post('/api/pipelines/:repo/:id/retry', async (req) => {
    const { repo, id } = parseWith(PipelineParams, req.params);
    return wrap(() => ci.retryPipeline(repo, id));
  });

  app.post('/api/pipelines/:repo/:id/cancel', async (req) => {
    const { repo, id } = parseWith(PipelineParams, req.params);
    return wrap(() => ci.cancelPipeline(repo, id));
  });

  app.post('/api/pipelines/:repo/jobs/:jobId/play', async (req) => {
    const { repo, jobId } = parseWith(JobParams, req.params);
    const body = parseWith(CiPlayJobRequestSchema, req.body ?? {});
    return wrap(() => ci.playJob(repo, jobId, body.variables));
  });

  app.post('/api/pipelines/:repo/jobs/:jobId/retry', async (req) => {
    const { repo, jobId } = parseWith(JobParams, req.params);
    return wrap(() => ci.retryJob(repo, jobId));
  });

  app.post('/api/pipelines/:repo/jobs/:jobId/cancel', async (req) => {
    const { repo, jobId } = parseWith(JobParams, req.params);
    return wrap(() => ci.cancelJob(repo, jobId));
  });
}
