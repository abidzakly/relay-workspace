import type { GitlabService } from '../gitlabService';
import type { OpenedLink } from './linkContext';

/**
 * Other MRs (`@mr:<iid>`, `!<iid>`) and branches (`@branch:<name>`) named in a thread's "Ask AI" chat, read from
 * GitLab so the AI can answer about them: description, commits and diff. Link-shaped, like `mentionContext`, so the
 * explain prompts take them in their `links` variable. Same repo only: every read goes through this repo's service.
 */

const REF_TEXT_MAX = 30_000;
const REFS_TEXT_TOTAL = 70_000;
const DESCRIPTION_MAX = 4_000;
const COMMITS_MAX = 30;

export interface RefDeps {
  svc: GitlabService;
  /** The cached open MR whose source branch is `branch` (same repo), so a branch with an MR reads as that MR. */
  mrForBranch: (branch: string) => number | null;
}

export async function refContext(
  d: RefDeps,
  i: {
    /** The MR the thread is on: never read again here, and the base a branch is compared with. */
    mr: { iid: number; targetBranch: string };
    branches: readonly string[];
    mrIids: readonly number[];
  },
): Promise<OpenedLink[]> {
  const iids = new Set(i.mrIids.filter((n) => n !== i.mr.iid));
  const branchOnly: string[] = [];
  for (const b of i.branches) {
    const n = d.mrForBranch(b);
    if (n !== null && n !== i.mr.iid) iids.add(n);
    else if (n === null) branchOnly.push(b);
  }
  const reads = await Promise.all([
    ...[...iids].map((n) => readMr(d.svc, n)),
    ...branchOnly.map((b) => readBranch(d.svc, b, i.mr.targetBranch)),
  ]);
  let budget = REFS_TEXT_TOTAL;
  return reads.map((r) => {
    if (!r.ok) return r;
    if (budget <= 0)
      return { url: r.url, ok: false, text: 'Not read: the ones before it filled the room.' };
    const text = clip(r.text, Math.min(REF_TEXT_MAX, budget));
    budget -= text.length;
    return { ...r, text };
  });
}

async function readMr(svc: GitlabService, iid: number): Promise<OpenedLink> {
  const fallback = `MR !${iid}`;
  try {
    const [detail, commits, diffs] = await Promise.all([
      svc.getMrDetailWithDescription(iid),
      svc.getMrCommits(iid).catch(() => null),
      svc.getMrDiffs(iid).catch(() => null),
    ]);
    const f = detail.fields;
    return {
      url: `MR !${iid} "${f.title}" [${f.state}] (${f.sourceBranch} → ${f.targetBranch})`,
      ok: true,
      text: [
        `Description:\n${clip(detail.description?.trim() || '(empty)', DESCRIPTION_MAX)}`,
        `Commits:\n${commitLines(commits?.commits ?? [])}`,
        `Diff:\n${diffText(diffs?.files ?? [])}`,
      ].join('\n\n'),
    };
  } catch {
    return {
      url: fallback,
      ok: false,
      text: 'Could not read: it is not an MR of this repository, or GitLab refused it.',
    };
  }
}

async function readBranch(svc: GitlabService, branch: string, base: string): Promise<OpenedLink> {
  const url = `Branch ${branch} (compared with ${base})`;
  try {
    const c = await svc.compare(base, branch);
    return {
      url,
      ok: true,
      text: [
        `Commits:\n${commitLines(c.commits)}`,
        `Diff:\n${diffText(c.files)}${c.truncated ? '\n[…more files not shown]' : ''}`,
      ].join('\n\n'),
    };
  } catch {
    return {
      url,
      ok: false,
      text: 'Could not read: the branch does not exist on GitLab, or GitLab refused it.',
    };
  }
}

function commitLines(
  commits: readonly { id: string; title?: string; message?: string | null }[],
): string {
  if (commits.length === 0) return '(none)';
  return commits
    .slice(0, COMMITS_MAX)
    .map((c) => `${c.id.slice(0, 8)} ${(c.title ?? c.message ?? '').split('\n')[0]}`)
    .join('\n');
}

function diffText(files: readonly { path: string; diff: string | null }[]): string {
  if (files.length === 0) return '(no changes)';
  return files.map((f) => `### ${f.path}\n${f.diff ?? '(no diff available)'}`).join('\n\n');
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}\n[…cut]` : s);
