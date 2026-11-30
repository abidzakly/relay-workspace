import { and, eq } from 'drizzle-orm';
import type { AppDb } from '../../db';
import { branchPushes, mrs } from '../../db/schema';

/** A branch reached origin: GitLab saw a push of it (webhook or branch poll), or it has an MR. */
export function branchPushed(store: AppDb, repoId: string, branch: string): boolean {
  const push = store.db
    .select({ sha: branchPushes.sha })
    .from(branchPushes)
    .where(and(eq(branchPushes.repoId, repoId), eq(branchPushes.branch, branch)))
    .get();
  if (push) return true;
  const mr = store.db
    .select({ iid: mrs.iid })
    .from(mrs)
    .where(and(eq(mrs.repoId, repoId), eq(mrs.sourceBranch, branch)))
    .get();
  return !!mr;
}
