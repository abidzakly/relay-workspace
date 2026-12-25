import { z } from 'zod';

/**
 * `@` file mentions in comment and chat boxes. A mention is the path as typed after `@`: repo-relative
 * (`lib/models/a.dart`) or a path on the computer running the host (`~/Work/x/rules.md`, `/Users/me/x.md`).
 */

/** Files one message may mention; the server reads at most this many. */
export const MENTION_MAX = 8;
/** Longest mention path accepted. */
export const MENTION_PATH_MAX = 1000;

export const MentionsSchema = z.array(z.string().min(1).max(MENTION_PATH_MAX)).max(MENTION_MAX);

/** A local path (`~`, `~/…`, `/…`) rather than one inside the repo. */
export const isLocalMention = (p: string): boolean =>
  p === '~' || p.startsWith('~/') || p.startsWith('/');

/**
 * Every `@path` in a message, in order, deduped. A path holds a `/` or a `.` (so `@alice` stays a person), may
 * start with `~/` or `/`, and loses trailing sentence punctuation.
 */
export function extractMentions(text: string, max = MENTION_MAX): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/(?:^|[\s([])@((?:~\/|\/)?[\w.~/-]+)/g)) {
    const p = m[1]!.replace(/[.,;:!?)\]]+$/, '');
    if (!p || !/[/.]/.test(p) || p.length > MENTION_PATH_MAX) continue;
    out.add(p);
    if (out.size >= max) break;
  }
  return [...out];
}

/** `@branch:<name>`: another branch of the repo, named for the agent to read with git (not a file). */
export const BRANCH_MENTION_PREFIX = 'branch:';

/**
 * The characters of a branch name after `@branch:`: everything git allows (`{`, `}`, `+`, `#`…) except whitespace and
 * `~ ^ : ? * [ ] \`. Regex source, for use inside a larger pattern.
 */
export const BRANCH_NAME_RE_SRC = '[^\\s~^:?*[\\]\\\\]+';

/** Every `@branch:<name>` in a message, in order, deduped (trailing sentence punctuation dropped). */
export function extractBranchMentions(text: string, max = MENTION_MAX): string[] {
  const out = new Set<string>();
  const re = new RegExp(`(?:^|[\\s([])@branch:(${BRANCH_NAME_RE_SRC})`, 'g');
  for (const m of text.matchAll(re)) {
    const b = m[1]!.replace(/[.,;:!?)\]]+$/, '');
    if (!b || b.length > 255) continue;
    out.add(b);
    if (out.size >= max) break;
  }
  return [...out];
}

/** The prompt paragraph for the branches a message tags (empty string when none). */
export function branchMentionNote(branches: readonly string[]): string {
  if (branches.length === 0) return '';
  return `Branches I referenced (written as @branch:<name>). They are other branches of this repository, not the one checked out. Read them with git: \`git fetch origin\` if one is missing locally, then \`git diff HEAD...<branch>\`, \`git show <branch>:<path>\`, \`git log <branch>\` (use \`origin/<branch>\` when only the remote has it). Do not check them out or change them unless I ask:\n${branches.map((b) => `- ${b}`).join('\n')}`;
}

/** The text with the branch note appended when it tags branches; unchanged otherwise. */
export function withBranchNote(text: string): string {
  const note = branchMentionNote(extractBranchMentions(text));
  return note ? `${text}\n\n${note}` : text;
}

/** `@mr:<iid>`: another MR of the same repo, read (description, commits, diff) for the AI. */
export const MR_MENTION_PREFIX = 'mr:';

/** MRs a message references: `@mr:<iid>` and GitLab's own `!<iid>`, in order, deduped. Same repo only. */
export function extractMrRefs(text: string, max = 3): number[] {
  const out = new Set<number>();
  for (const m of text.matchAll(/(?:^|[\s([])(?:@mr:|!)(\d{1,9})\b/g)) {
    out.add(Number(m[1]));
    if (out.size >= max) break;
  }
  return [...out];
}

/** `@session:<title-slug>-<id8>`: another Relay session (agent or chat), read through its digest. */
export const SESSION_MENTION_PREFIX = 'session:';

/** The short id a session mention ends with: the session id's first 8 letters and digits. */
export const sessionShortId = (id: string): string => id.replace(/[^a-z0-9]/g, '').slice(0, 8);

/** How a session is mentioned: `@session:` + its title as a slug + its short id, e.g. `@session:fix-login-3f2a9c01`. */
export function sessionMentionToken(title: string, id: string): string {
  const slug = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return `@${SESSION_MENTION_PREFIX}${slug ? `${slug}-` : ''}${sessionShortId(id)}`;
}

/** The body after `@session:` (letters, digits, `-`). Regex source. */
export const SESSION_LABEL_RE_SRC = '[a-z0-9-]*[a-z0-9]{8}';

/** Every `@session:<label>` in a message, in order, deduped by short id: the label and the short id it ends with. */
export function extractSessionMentions(
  text: string,
  max = MENTION_MAX,
): { label: string; shortId: string }[] {
  const out = new Map<string, string>();
  const re = new RegExp(`(?:^|[\\s([])@session:(${SESSION_LABEL_RE_SRC})(?![a-z0-9-])`, 'g');
  for (const m of text.matchAll(re)) {
    const label = m[1]!;
    const shortId = label.slice(-8);
    if (label.length > 8 && label[label.length - 9] !== '-') continue;
    if (!out.has(shortId)) out.set(shortId, label);
    if (out.size >= max) break;
  }
  return [...out].map(([shortId, label]) => ({ label, shortId }));
}

/** `GET /api/cockpit/ws/:id/branches`: branch names `@branch:` can suggest. */
export const WsBranchSchema = z.object({
  name: z.string(),
  local: z.boolean(),
  remote: z.boolean(),
  current: z.boolean(),
});
export type WsBranch = z.infer<typeof WsBranchSchema>;

export const MentionChangedFileSchema = z.object({
  path: z.string(),
  added: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  status: z.enum(['added', 'modified', 'renamed', 'deleted']),
});
export type MentionChangedFile = z.infer<typeof MentionChangedFileSchema>;

/** `GET /api/mrs/:repo/:iid/mention-files`: what `@` can suggest for one MR. */
export const MrMentionFilesSchema = z.object({
  changed: z.array(MentionChangedFileSchema),
  /** Every file of the repo at the MR's source branch (capped). */
  repo: z.array(z.string()),
  /** `workspace` = the local checkout; `gitlab` = the API tree; `none` = could not be read. */
  repoSource: z.enum(['workspace', 'gitlab', 'none']),
  truncated: z.boolean(),
  /** `https://gitlab/group/proj/-/blob/<source branch>/`; a path appended gives the file's page. null = unknown. */
  blobBase: z.string().nullable(),
});
export type MrMentionFiles = z.infer<typeof MrMentionFilesSchema>;

export const LocalDirEntrySchema = z.object({ name: z.string(), dir: z.boolean() });
export type LocalDirEntry = z.infer<typeof LocalDirEntrySchema>;

/** `GET /api/cockpit/fs/list?path=`: one folder on the host, inside (or leading to) the workspace roots. */
export const LocalDirListingSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    entries: z.array(LocalDirEntrySchema),
    truncated: z.boolean(),
  }),
  z.object({ status: z.literal('not_allowed') }),
  z.object({ status: z.literal('not_found') }),
  z.object({ status: z.literal('unsupported'), reason: z.string() }),
]);
export type LocalDirListing = z.infer<typeof LocalDirListingSchema>;
