import type { DeckSource } from '@relay/shared';
import type { ConfigStore } from '../../config/store';
import type { AppDb } from '../../db';
import type { Logger } from '../../util/logger';
import { GitlabApiError, GitlabService } from '../gitlabService';
import type { HttpClient } from '../httpClient';
import type { StackParentLookup } from '../cockpit/workspaces';
import { findStackParent, ownCommitsCompare } from '../stackParent';
import { filesReason } from '../mrDetail';
import { inboxItem } from '../mrInbox';
/** Kept here for existing importers. */
export { ownCommitsCompare } from '../stackParent';
import { DeckError, type DeckCommitReader, type DeckDiff, type DeckDiffReader } from './reviewDeck';

/**
 * Where a deck's diff comes from (two sources, one UI).
 *  - `mr` / `compare`: GitLab (the same reads as the Code Reviewer).
 *  - `local`: `git diff` in a workspace on the Mac (through `localDiff`).
 */
export interface DiffSourceDeps {
  config: ConfigStore;
  cache: AppDb;
  http: HttpClient;
  log: Logger;
  /** workspace diffs; `stackParent` finds a stacked branch's parent on GitLab. */
  localDiff?: (
    source: Extract<DeckSource, { kind: 'local' }>,
    stackParent: StackParentLookup,
  ) => Promise<DeckDiff>;
  /** the workspace that holds a repo (for "send to agent" from an MR deck). */
  workspaceForRepo?: (repoId: string) => string | null;
  /** Pushed branches without an open MR (merged ones too), so they count as stack parents. */
  branchHeads?: (repoId: string) => readonly { branch: string; sha: string }[];
  now?: () => number;
}

export function createDiffReader(d: DiffSourceDeps): DeckDiffReader {
  const svc = (repoId: string) => {
    if (!d.config.getRepo(repoId)) throw new DeckError(404, 'repo_not_found', 'Unknown repository');
    try {
      return GitlabService.forRepo(d.config, repoId, { http: d.http, store: d.cache, log: d.log });
    } catch {
      throw new DeckError(409, 'gitlab_not_configured', 'GitLab host is not configured');
    }
  };
  const upstream = (e: unknown): never => {
    if (e instanceof GitlabApiError) throw new DeckError(502, `gitlab_${e.kind}`, filesReason(e));
    throw e;
  };
  const heads = (repoId: string) => (d.branchHeads ? () => d.branchHeads!(repoId) : undefined);
  const target = (repoId: string) => {
    const ws = d.workspaceForRepo?.(repoId) ?? null;
    return ws ? { workspaceId: ws } : null;
  };

  return async (source) => {
    if (source.kind === 'local') {
      if (!d.localDiff)
        throw new DeckError(409, 'local_unavailable', 'Local workspaces are not set up.');
      return d.localDiff(source, async (repoId, base, branch) => {
        if (!d.config.getRepo(repoId)) return { parent: null, failed: false };
        try {
          const found = await findStackParent(svc(repoId), base, branch, heads(repoId));
          return { parent: found.parent?.branch ?? null, failed: found.failed };
        } catch (e) {
          // Not pushed yet: nothing on GitLab to stack on, the full local diff is the whole story.
          if (e instanceof GitlabApiError && e.kind === 'not_found')
            return { parent: null, failed: false };
          return { parent: null, failed: true };
        }
      });
    }
    const repo = d.config.getRepo(source.repoId);
    if (source.kind === 'mr') {
      const item = inboxItem(
        d.cache,
        d.config.listReposFull(),
        d.config.getGlobal(),
        source.repoId,
        source.iid,
        (d.now ?? Date.now)(),
      );
      if (!item) throw new DeckError(404, 'mr_not_found', 'This MR is not in the local cache.');
      const gitlab = svc(source.repoId);
      const full = await gitlab.compare(item.targetBranch, item.sourceBranch).catch(() => null);
      // Only tells later pushes apart: the deck still works without it.
      const headSha = full?.commits[0]?.id ?? null;
      const own = full
        ? await ownCommitsCompare(
            gitlab,
            item.targetBranch,
            item.sourceBranch,
            heads(source.repoId),
            full,
          )
        : null;
      const r = own?.parent
        ? { files: own.compare.files, truncated: own.compare.truncated }
        : await gitlab.getMrDiffs(source.iid).catch(upstream);
      return {
        headSha,
        title: item.title,
        subtitle: `${item.repoName} · !${item.iid} · ${item.sourceBranch} → ${own?.parent ?? item.targetBranch}`,
        files: r.files,
        truncated: r.truncated,
        base: {
          ref: own?.parent ?? item.targetBranch,
          parent: !!own?.parent,
          failed: !own || own.failed,
        },
        card: item.card
          ? { title: item.card.title, status: item.card.status, url: item.card.url }
          : null,
        agentTarget: target(source.repoId),
      };
    }
    const gitlab = svc(source.repoId);
    const full = await gitlab.compare(source.from, source.to).catch(upstream);
    const own = await ownCommitsCompare(gitlab, source.from, source.to, heads(source.repoId), full);
    const r = own.compare;
    return {
      headSha: full.commits[0]?.id ?? null,
      title: source.to,
      subtitle: `${repo?.name ?? source.repoId} · ${own.parent ?? source.from}...${source.to} · ${r.commitCount} commit`,
      files: r.files,
      truncated: r.truncated,
      base: { ref: own.parent ?? source.from, parent: !!own.parent, failed: own.failed },
      card: null,
      agentTarget: target(source.repoId),
    };
  };
}

export function createCommitReader(
  d: Pick<DiffSourceDeps, 'config' | 'cache' | 'http' | 'log'>,
): DeckCommitReader {
  return async (repoId, from, to) => {
    const r = await GitlabService.forRepo(d.config, repoId, {
      http: d.http,
      store: d.cache,
      log: d.log,
    }).compare(from, to);
    return {
      commits: r.commits.map((c) => ({ id: c.id, message: c.message ?? c.title })),
      truncated: r.commitCount > r.commits.length,
    };
  };
}
