import type { ConfigStore } from '../config/store';
import type { AppDb } from '../db';
import type { Logger } from '../util/logger';
import type { BuildQueue } from './buildQueue';
import { GitlabService } from './gitlabService';
import type { HttpClient } from './httpClient';
import { parseOriginBranches, type PreviewBranchLister } from './previewPlan';

/**
 * The QA preview picker's branches: GitLab first (it knows `protected` and `merged`), else the bot clone's origin refs
 * as of its last fetch (unmerged only, protection unknown), else none. Never throws: the MRs still list without it.
 */
export function previewBranchLister(deps: {
  config: ConfigStore;
  cache: AppDb;
  http: HttpClient;
  log: Logger;
  builds: Pick<BuildQueue, 'originBranchLines'>;
}): PreviewBranchLister {
  return async (repoId, baseBranch) => {
    try {
      const svc = GitlabService.forRepo(deps.config, repoId, {
        http: deps.http,
        store: deps.cache,
        log: deps.log,
      });
      const { branches } = await svc.listBranches();
      return {
        source: 'gitlab',
        branches: branches.map((b) => ({
          name: b.name,
          protected: b.protected,
          merged: b.merged,
          committedAt: b.committedAt,
        })),
      };
    } catch (e) {
      deps.log.warn({ repoId, err: (e as Error).message }, 'QA preview: GitLab branches failed');
    }
    try {
      const lines = await deps.builds.originBranchLines(repoId, baseBranch);
      if (lines !== null) return { source: 'clone', branches: parseOriginBranches(lines) };
    } catch (e) {
      deps.log.warn({ repoId, err: (e as Error).message }, 'QA preview: clone branches failed');
    }
    return { source: 'none', branches: [] };
  };
}
