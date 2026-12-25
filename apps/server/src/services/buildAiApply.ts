import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, normalize, relative, resolve } from 'node:path';
import type { AiGeneratedBy, BuildFileEdit, PreviewItem } from '@relay/shared';
import { BuildError } from './flutterBuild';

/**
 * The local half of "Fix with AI": files changed inside a build's clone, never committed to a branch anyone shares.
 * The AI itself sits behind `BuildAiFixer`, so the queue never imports the AI service.
 */

export interface BuildAiFixer {
  /** The whole file with the conflict resolved, and one sentence on how. Throws when the AI cannot. */
  resolveConflict(input: {
    path: string;
    content: string;
    mr: PreviewItem;
    before: readonly PreviewItem[];
  }): Promise<{ content: string; note: string; generatedBy?: AiGeneratedBy }>;
}

/** What a job asked the AI to do: resolve preview conflicts, and/or apply edits after the merges. */
export interface AiAssist {
  conflicts: boolean;
  edits: BuildFileEdit[];
}

export const CONFLICT_FILE_MAX_BYTES = 150_000;
const MARKER_RE = /^(<{7}|={7}|>{7})( |$)/m;

export const hasConflictMarkers = (text: string) => MARKER_RE.test(text);

/** A path from the AI is data: it must stay inside the clone. */
export function insideRoot(root: string, path: string): string | null {
  if (!path || isAbsolute(path) || path.includes('\0')) return null;
  const full = resolve(root, normalize(path));
  const rel = relative(root, full);
  return rel === '' || rel.startsWith('..') || isAbsolute(rel) ? null : full;
}

/** Reads `state.aiAssist`; null when absent or unusable. */
export function aiAssistOf(raw: unknown): AiAssist | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const edits = Array.isArray(o.edits)
    ? o.edits.flatMap((e: unknown) => {
        if (typeof e !== 'object' || e === null) return [];
        const x = e as Record<string, unknown>;
        return typeof x.path === 'string' &&
          typeof x.search === 'string' &&
          typeof x.replace === 'string'
          ? [{ path: x.path, search: x.search, replace: x.replace }]
          : [];
      })
    : [];
  return { conflicts: o.conflicts === true, edits };
}

const count = (text: string, part: string) => text.split(part).length - 1;

/**
 * Checks the edits against the files as they are now and returns the new contents, without writing. Every `search`
 * must occur exactly once (edits to one file apply in order); an empty `search` creates a file that does not exist.
 */
export async function planEdits(
  root: string,
  edits: readonly BuildFileEdit[],
): Promise<{ path: string; before: string | null; after: string }[]> {
  const files = new Map<string, { before: string | null; after: string }>();
  for (const e of edits) {
    const full = insideRoot(root, e.path);
    if (!full) throw new BuildError('ai_fix_not_applicable', `The fix names a bad path: ${e.path}`);
    let f = files.get(e.path);
    if (!f) {
      const before = await readFile(full, 'utf8').catch(() => null);
      f = { before, after: before ?? '' };
      files.set(e.path, f);
    }
    if (e.search === '') {
      if (f.before !== null) {
        throw new BuildError('ai_fix_not_applicable', `${e.path} already exists`);
      }
      f.after = e.replace;
      continue;
    }
    const n = count(f.after, e.search);
    if (n !== 1) {
      throw new BuildError(
        'ai_fix_not_applicable',
        `The fix for ${e.path} no longer matches the code (${n === 0 ? 'not found' : 'found more than once'})`,
      );
    }
    f.after = f.after.replace(e.search, () => e.replace);
  }
  return [...files].map(([path, f]) => ({ path, ...f }));
}

/** Writes what `planEdits` checked. */
export async function applyEdits(
  root: string,
  edits: readonly BuildFileEdit[],
): Promise<{ path: string; before: string | null; after: string }[]> {
  const planned = await planEdits(root, edits);
  for (const f of planned) {
    const full = insideRoot(root, f.path)!;
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, f.after);
  }
  return planned;
}
