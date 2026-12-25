import { MENTION_MAX, extractMrRefs } from '@relay/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { AppDb } from '../../db';
import { mrs } from '../../db/schema';
import type { WorkspaceService } from './workspaces';

export interface MentionedMr {
  iid: number;
  title: string;
  state: string;
  sourceBranch: string;
  targetBranch: string;
  webUrl: string | null;
}

/** The prompt paragraph for the MRs a message references (empty string when none). */
export function mrMentionNote(list: readonly MentionedMr[]): string {
  if (list.length === 0) return '';
  const line = (m: MentionedMr): string => {
    const head = `- !${m.iid} "${m.title}" [${m.state}]: ${m.sourceBranch} → ${m.targetBranch}`;
    const gone =
      m.state === 'merged' || m.state === 'closed'
        ? ' Its branch may be deleted by now: then read it from the URL, or for a merged MR from its merge commit on the target branch (`git log --grep`).'
        : '';
    return `${head}${m.webUrl ? ` (${m.webUrl})` : ''}.${gone}`;
  };
  return `Merge requests I referenced (written as !<iid> or @mr:<iid>). They are MRs of this repository, open, merged or closed as marked. Read one with git: \`git fetch origin\`, then \`git log origin/<target>..origin/<source>\` and \`git diff origin/<target>...origin/<source>\`. Do not check them out or change them unless I ask:\n${list.map(line).join('\n')}`;
}

/**
 * The MR note for a message sent in a workspace session: the `!<iid>` / `@mr:<iid>` it holds, looked up among the
 * cached MRs of the workspace's registered repo (a worktree's comes from its parent). Unknown iids are left out.
 */
export function mrMentionsFor(
  db: AppDb,
  workspaces: Pick<WorkspaceService, 'get'>,
): (workspaceId: string, texts: readonly string[]) => string {
  return (workspaceId, texts) => {
    const iids = extractMrRefs(texts.join('\n'), MENTION_MAX);
    if (iids.length === 0) return '';
    let repoId: string | null;
    try {
      const ws = workspaces.get(workspaceId);
      repoId = ws.repoId ?? (ws.parentId ? workspaces.get(ws.parentId).repoId : null);
    } catch {
      return '';
    }
    if (!repoId) return '';
    const rows = db.db
      .select({
        iid: mrs.iid,
        title: mrs.title,
        state: mrs.state,
        sourceBranch: mrs.sourceBranch,
        targetBranch: mrs.targetBranch,
        webUrl: mrs.webUrl,
      })
      .from(mrs)
      .where(and(eq(mrs.repoId, repoId), inArray(mrs.iid, iids)))
      .all();
    const by = new Map(rows.map((r) => [r.iid, r]));
    return mrMentionNote(iids.flatMap((n) => by.get(n) ?? []));
  };
}
