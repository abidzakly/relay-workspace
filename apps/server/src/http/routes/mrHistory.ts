import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { MrCompareQuerySchema, RepoIdSchema } from '@relay/shared';
import { GitlabApiError, GitlabService } from '../../services/gitlabService';
import { filesReason } from '../../services/mrDetail';
import {
  HistoryRefError,
  readCommitDiff,
  readMrHistory,
  readVersionCompare,
} from '../../services/mrHistory';
import { HttpError, parseWith } from '../errors';
import type { MrRouteDeps } from './mrs';

const ParamsSchema = z.object({ repo: RepoIdSchema, iid: z.coerce.number().int().positive() });
const CommitParamsSchema = ParamsSchema.extend({ sha: z.string().regex(/^[0-9a-f]{7,64}$/i) });

/** GitLab errors become a plain reason (never token, headers or bodies). */
function upstream(e: unknown): never {
  if (e instanceof HistoryRefError) throw new HttpError(404, 'not_in_mr', e.message);
  if (e instanceof GitlabApiError) {
    const status = e.kind === 'not_found' ? 404 : e.kind === 'rate_limited' ? 429 : 502;
    throw new HttpError(status, `gitlab_${e.kind}`, filesReason(e));
  }
  throw e;
}

/**
 * MR history for the drawer, READ-ONLY (GETs to GitLab only):
 *  - `GET /api/mrs/:repo/:iid/history`: commits (newest first) + diff versions (oldest first).
 *  - `GET /api/mrs/:repo/:iid/commits/:sha/diff`: the diff one commit of this MR introduced.
 *  - `GET /api/mrs/:repo/:iid/compare?diffId=&startSha=&path=`: changes between two diff versions of this MR.
 */
export function registerMrHistoryRoutes(app: FastifyInstance, deps: MrRouteDeps): void {
  const now = deps.now ?? Date.now;
  const reader = (repoId: string) => {
    if (!deps.store.getRepo(repoId))
      throw new HttpError(404, 'repo_not_found', 'Unknown repository');
    try {
      return GitlabService.forRepo(deps.store, repoId, {
        http: deps.http,
        store: deps.cache,
        log: deps.log,
      });
    } catch {
      throw new HttpError(409, 'gitlab_not_configured', 'GitLab host is not configured');
    }
  };

  app.get('/api/mrs/:repo/:iid/history', async (req) => {
    const { repo, iid } = parseWith(ParamsSchema, req.params);
    const r = reader(repo);
    try {
      return await readMrHistory(r, repo, iid, now());
    } catch (e) {
      return upstream(e);
    }
  });

  app.get('/api/mrs/:repo/:iid/commits/:sha/diff', async (req) => {
    const { repo, iid, sha } = parseWith(CommitParamsSchema, req.params);
    const r = reader(repo);
    try {
      return await readCommitDiff(r, repo, iid, sha, now());
    } catch (e) {
      return upstream(e);
    }
  });

  app.get('/api/mrs/:repo/:iid/compare', async (req) => {
    const { repo, iid } = parseWith(ParamsSchema, req.params);
    const q = parseWith(MrCompareQuerySchema, req.query);
    const r = reader(repo);
    try {
      return await readVersionCompare(
        r,
        repo,
        iid,
        { diffId: q.diffId, startSha: q.startSha, ...(q.path ? { path: q.path } : {}) },
        now(),
      );
    } catch (e) {
      return upstream(e);
    }
  });
}
