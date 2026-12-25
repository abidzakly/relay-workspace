import { isLocalMention, type MrMentionFiles } from '@relay/shared';
import type { GitlabService } from '../gitlabService';
import type { CockpitHost, WsRef } from './host';
import type { OpenedLink } from './linkContext';

/**
 * `@` file mentions for an MR: what the box can suggest (changed files first, then the whole repo) and, when a
 * message is sent, the text of the files it mentions so the AI can read them (it runs headless, like links).
 */

const REPO_TREE_MAX_PAGES = 50; // × 100 entries
const TREE_TTL_MS = 5 * 60_000;
const FILE_TEXT_MAX = 64 * 1024;
const FILES_TEXT_TOTAL = 200 * 1024;

const treeCache = new Map<string, { at: number; paths: string[]; truncated: boolean }>();

export interface MentionDeps {
  svc: GitlabService;
  host: CockpitHost;
  /** The local checkout of the repo, when one is linked. */
  ws: WsRef | null;
}

/** `https://gitlab/group/proj/-/merge_requests/12` + branch → `https://gitlab/group/proj/-/blob/<branch>/`. */
export function blobBase(mrWebUrl: string | null, branch: string): string | null {
  if (!mrWebUrl) return null;
  const m = /^(https?:\/\/.+?)\/-\/merge_requests\/\d+/.exec(mrWebUrl);
  if (!m) return null;
  return `${m[1]}/-/blob/${branch.split('/').map(encodeURIComponent).join('/')}/`;
}

export async function mentionFiles(
  d: MentionDeps,
  mr: { iid: number; sourceBranch: string; webUrl: string | null; repoId: string },
): Promise<MrMentionFiles> {
  const [diffs, tree] = await Promise.all([
    d.svc.getMrDiffs(mr.iid).catch(() => null),
    repoTree(d, mr.repoId, mr.sourceBranch),
  ]);
  return {
    changed: (diffs?.files ?? []).map((f) => ({
      path: f.path,
      added: f.additions,
      removed: f.deletions,
      status: f.kind,
    })),
    repo: tree.paths,
    repoSource: tree.source,
    truncated: tree.truncated,
    blobBase: blobBase(mr.webUrl, mr.sourceBranch),
  };
}

async function repoTree(
  d: MentionDeps,
  repoId: string,
  ref: string,
): Promise<{ paths: string[]; truncated: boolean; source: MrMentionFiles['repoSource'] }> {
  if (d.ws) {
    try {
      return { ...(await d.host.wsTree(d.ws)), source: 'workspace' };
    } catch {
      /* host agent away: fall back to GitLab */
    }
  }
  const key = `${repoId}\n${ref}`;
  const hit = treeCache.get(key);
  if (hit && Date.now() - hit.at < TREE_TTL_MS) return { ...hit, source: 'gitlab' };
  try {
    const t = await d.svc.listTree(ref, REPO_TREE_MAX_PAGES);
    treeCache.set(key, { at: Date.now(), ...t });
    return { ...t, source: 'gitlab' };
  } catch {
    return { paths: [], truncated: false, source: 'none' };
  }
}

/**
 * The mentioned files as link-shaped context (`File: <path>` + text), so the explain prompts take them with no new
 * variable. Repo paths come from the checkout (or GitLab at the source branch); `~/` and `/` paths from the host,
 * inside the workspace roots only. A file that cannot be read says so instead.
 */
export async function mentionContext(
  d: MentionDeps,
  ref: string,
  mentions: readonly string[],
): Promise<OpenedLink[]> {
  let budget = FILES_TEXT_TOTAL;
  const out: OpenedLink[] = [];
  for (const p of mentions) {
    const url = `File: ${p}`;
    if (budget <= 0) {
      out.push({ url, ok: false, text: 'Not read: the files before it filled the room.' });
      continue;
    }
    try {
      const text = clip(await readMention(d, ref, p), Math.min(FILE_TEXT_MAX, budget));
      budget -= text.length;
      out.push({ url, ok: true, text });
    } catch (e) {
      out.push({ url, ok: false, text: `Could not read: ${(e as Error).message}` });
    }
  }
  return out;
}

async function readMention(d: MentionDeps, ref: string, p: string): Promise<string> {
  if (isLocalMention(p)) {
    if (!d.host.fsReadText) throw new Error('local files are not available here');
    const r = await d.host.fsReadText(p);
    return r.truncated ? `${r.content}\n[…cut]` : r.content;
  }
  const rel = p.replace(/^\.\//, '');
  // GitLab first: the checkout may sit on another branch. The checkout covers files not pushed yet.
  try {
    return await d.svc.readRawFile(rel, ref);
  } catch (e) {
    if (!d.ws) throw e;
    return (await d.host.wsReadFile(d.ws, rel)).content;
  }
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}\n[…cut]` : s);
