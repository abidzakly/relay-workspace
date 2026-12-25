import {
  BRANCH_MENTION_PREFIX,
  BRANCH_NAME_RE_SRC,
  FIGMA_MENTION_PREFIX,
  NOTION_MENTION_PREFIX,
  SESSION_MENTION_PREFIX,
  isLocalMention,
  MR_MENTION_PREFIX,
} from '@relay/shared';

/** Pure helpers for `@` file mentions: the trigger before the caret, path parts, and splitting text into tokens. */

export interface MentionTrigger {
  /** Index of the `@`. */
  from: number;
  /** What follows the `@`, up to the caret. */
  query: string;
  /**
   * `local` = a path on the computer (`~/…`, `/…`); `repo` = a path in the repository (or a person); `branch` =
   * `@branch:<name>`; `figma` = `@figma:<label>`; `mr` = `@mr:<iid>` or `!<iid>` (another MR of the same repo).
   */
  mode: 'repo' | 'local' | 'branch' | 'figma' | 'notion' | 'mr' | 'session';
  /** `!` when typed GitLab's way (`!12`); `@` otherwise. */
  sigil?: '@' | '!';
}

const QUERY_MAX = 300;

/** The `@query` right before the caret (after a line start, a space, `(` or `[`), or null. */
const BRANCH_TRIGGER_RE = new RegExp(`(^|[\\s([])@(branch:(?:${BRANCH_NAME_RE_SRC})?)$`);

export function mentionAt(value: string, caret: number): MentionTrigger | null {
  const before = value.slice(0, caret);
  // `!12`: GitLab's MR reference. Only digits follow, so `!important` never opens the list.
  const bang = /(^|[\s([])!(\d{0,9})$/.exec(before);
  if (bang) {
    const query = bang[2]!;
    return { from: caret - query.length - 1, query, mode: 'mr', sigil: '!' };
  }
  // A branch name may hold `{`, `}`, `+`…: the list stays open while one is typed.
  const m = BRANCH_TRIGGER_RE.exec(before) ?? /(^|[\s([])@([\w.~/:-]*)$/.exec(before);
  if (!m) return null;
  const query = m[2]!;
  if (query.length > QUERY_MAX) return null;
  return {
    from: caret - query.length - 1,
    query,
    mode: query.startsWith(BRANCH_MENTION_PREFIX)
      ? 'branch'
      : query.startsWith(MR_MENTION_PREFIX)
        ? 'mr'
        : query.startsWith(FIGMA_MENTION_PREFIX)
          ? 'figma'
          : query.startsWith(NOTION_MENTION_PREFIX)
            ? 'notion'
            : query.startsWith(SESSION_MENTION_PREFIX)
              ? 'session'
              : query === '~' || isLocalMention(query)
                ? 'local'
                : 'repo',
  };
}

/**
 * How a file attached to a message is mentioned: its name as one `@` token (anything but letters, digits, `_`, `.`
 * and `-` becomes `-`), e.g. `@2026-12-15_13-10-02.png`.
 */
export const attachToken = (name: string): string => name.replace(/[^\w.-]/g, '-');

/**
 * The `@path` token that starts at `from` in `text` (a folder picked from the list, maybe typed further), without its
 * trailing sentence punctuation, or null when no path token starts there.
 */
export function pathTokenAt(text: string, from: number): string | null {
  const m = /^@(?:~\/|\/)?[\w.~/-]+/.exec(text.slice(from));
  if (!m) return null;
  const token = m[0].replace(/[.,;:!?)\]]+$/, '');
  return /[/.]/.test(token.slice(1)) ? token : null;
}

export const baseName = (p: string): string => {
  const t = p.endsWith('/') ? p.slice(0, -1) : p;
  return t.slice(t.lastIndexOf('/') + 1) || t;
};

export const dirName = (p: string): string => {
  const t = p.endsWith('/') ? p.slice(0, -1) : p;
  const i = t.lastIndexOf('/');
  return i > 0 ? t.slice(0, i + 1) : '';
};

/** `~/Work/mar` → folder `~/Work/` and the name being typed, `mar`. A bare `~` lists the home folder. */
export function localParts(query: string): { dir: string; prefix: string } {
  if (query === '~') return { dir: '~/', prefix: '' };
  const i = query.lastIndexOf('/');
  return { dir: query.slice(0, i + 1), prefix: query.slice(i + 1) };
}

export type MentionPiece =
  | { text: string }
  | { path: string; raw: string }
  | { branch: string; raw: string }
  | { mr: number; raw: string }
  | { figma: string; raw: string }
  | { notion: string; raw: string }
  /** `@session:<slug>-<id8>`: another Relay session. */
  | { session: string; raw: string }
  /** `@<e-mail>`: someone to invite, picked from the People section. */
  | { person: string; raw: string }
  /** `@red-1`: a mark drawn on an attached image (only names the caller passes as `marks`). */
  | { mark: string; raw: string };

const SPLIT_RE = new RegExp(
  `(^|[\\s([])(?:!(\\d{1,9})(?![\\w])|@([\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+)|@(figma:[a-z0-9-]+|notion:[a-z0-9-]+|session:[a-z0-9-]+|mr:\\d{1,9}\\b|branch:${BRANCH_NAME_RE_SRC}|(?:~\\/|\\/)?[\\w.~/-]+))`,
  'g',
);

/**
 * Text split into plain runs, `@path` tokens (a path holds a `/` or `.`, so `@alice` stays text), `@branch:<name>`
 * and `@mr:<iid>` / `!<iid>` tokens. Trailing sentence punctuation is left out of the token. Joining every piece's text/raw gives the input back.
 * `marks`: names of marks drawn on attached images (`red-1`); those become mark tokens although they hold no `/` or `.`.
 */
export function splitMentions(text: string, marks?: ReadonlySet<string>): MentionPiece[] {
  const out: MentionPiece[] = [];
  let last = 0;
  for (const m of text.matchAll(SPLIT_RE)) {
    if (m[2]) {
      const at = m.index + m[1]!.length;
      if (at > last) out.push({ text: text.slice(last, at) });
      out.push({ mr: Number(m[2]), raw: `!${m[2]}` });
      last = at + 1 + m[2].length;
      continue;
    }
    if (m[3]) {
      const email = m[3].replace(/\.+$/, '');
      const at = m.index + m[1]!.length;
      if (at > last) out.push({ text: text.slice(last, at) });
      out.push({ person: email, raw: `@${email}` });
      last = at + 1 + email.length;
      continue;
    }
    let path = m[4]!;
    const trail = /[.,;:!?)\]]+$/.exec(path)?.[0] ?? '';
    path = path.slice(0, path.length - trail.length);
    if (path.startsWith(FIGMA_MENTION_PREFIX)) {
      path = path.replace(/-+$/, '');
      const figma = path.slice(FIGMA_MENTION_PREFIX.length);
      if (!figma) continue;
      const at = m.index + m[1]!.length;
      if (at > last) out.push({ text: text.slice(last, at) });
      out.push({ figma, raw: `@${path}` });
      last = at + 1 + path.length;
      continue;
    }
    if (path.startsWith(NOTION_MENTION_PREFIX)) {
      path = path.replace(/-+$/, '');
      const notion = path.slice(NOTION_MENTION_PREFIX.length);
      if (!notion) continue;
      const at = m.index + m[1]!.length;
      if (at > last) out.push({ text: text.slice(last, at) });
      out.push({ notion, raw: `@${path}` });
      last = at + 1 + path.length;
      continue;
    }
    if (path.startsWith(SESSION_MENTION_PREFIX)) {
      path = path.replace(/-+$/, '');
      const session = path.slice(SESSION_MENTION_PREFIX.length);
      if (!/^(?:[a-z0-9-]*-)?[a-z0-9]{8}$/.test(session)) continue;
      const at = m.index + m[1]!.length;
      if (at > last) out.push({ text: text.slice(last, at) });
      out.push({ session, raw: `@${path}` });
      last = at + 1 + path.length;
      continue;
    }
    if (path.startsWith(MR_MENTION_PREFIX)) {
      const at = m.index + m[1]!.length;
      if (at > last) out.push({ text: text.slice(last, at) });
      out.push({ mr: Number(path.slice(MR_MENTION_PREFIX.length)), raw: `@${path}` });
      last = at + 1 + path.length;
      continue;
    }
    const branch = path.startsWith(BRANCH_MENTION_PREFIX)
      ? path.slice(BRANCH_MENTION_PREFIX.length)
      : null;
    if (branch === null && path && marks?.has(path)) {
      const at = m.index + m[1]!.length;
      if (at > last) out.push({ text: text.slice(last, at) });
      out.push({ mark: path, raw: `@${path}` });
      last = at + 1 + path.length;
      continue;
    }
    if (branch === '' || (branch === null && (!path || !/[/.]/.test(path)))) continue;
    const at = m.index + m[1]!.length;
    if (at > last) out.push({ text: text.slice(last, at) });
    out.push(branch !== null ? { branch, raw: `@${path}` } : { path, raw: `@${path}` });
    last = at + 1 + path.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}
