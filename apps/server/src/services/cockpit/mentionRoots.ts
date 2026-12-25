import { isAbsolute, resolve } from 'node:path';
import { expandHome } from '../../util/platform';

/**
 * Folders whose files may be `@`-mentioned (Ask AI, Test Bench findings, chats). A setting, kept apart from the
 * workspace roots: listing and reading a file the user points at is wider than where a workspace may live. Unset
 * means "the workspace roots". `/` opens the whole computer. Stored as typed (`~/Downloads`): the host computer
 * expands `~`, since the dashboard may run in Docker.
 */

/** `state.mention.roots`: string[], or absent for the default. */
export const MENTION_ROOTS_STATE = 'mention.roots';
export const MENTION_ROOTS_MAX = 20;

/** Typed folders → absolute, deduped. Relative paths and NUL bytes are dropped. Run on the host computer. */
export function parseMentionRoots(raw: readonly string[]): string[] {
  const out = raw
    .map((s) => s.trim())
    .filter((s) => s && !s.includes('\0'))
    .map((s) => expandHome(s))
    .filter((s) => isAbsolute(s))
    .map((s) => resolve(s));
  return [...new Set(out)];
}

/** The saved list as typed, or undefined for the default (an empty or broken value counts as unset). */
export function savedMentionRoots(get: (name: string) => unknown): readonly string[] | undefined {
  const v = get(MENTION_ROOTS_STATE);
  if (!Array.isArray(v)) return undefined;
  const list = v.filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
  return list.length ? list.slice(0, MENTION_ROOTS_MAX) : undefined;
}
