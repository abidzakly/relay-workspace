import { structuredPatch } from 'diff';
import { DIFF_TEXT_MAX, type DiffFile } from '@relay/shared';

/**
 * Two whole texts of one file → a `DiffFile` the Code Reviewer can draw (hunks only, GitLab style, 3 lines of
 * context). Used where Relay holds both sides itself, e.g. a conflicting file's two sides while resolving a restack.
 * null = the file does not exist on that side. `context`: lines kept around each change (a huge number = the whole
 * file in one hunk).
 */
export function diffFileFromTexts(
  path: string,
  oldText: string | null,
  newText: string | null,
  { context = 3 }: { context?: number } = {},
): DiffFile {
  const kind = oldText === null ? 'added' : newText === null ? 'deleted' : 'modified';
  const base = { path, oldPath: null, kind, binary: false, collapsed: false } as const;
  if ((oldText?.length ?? 0) > DIFF_TEXT_MAX || (newText?.length ?? 0) > DIFF_TEXT_MAX) {
    return { ...base, diff: null, tooLarge: true, additions: 0, deletions: 0 };
  }
  const patch = structuredPatch(path, path, oldText ?? '', newText ?? '', undefined, undefined, {
    context,
  });
  let additions = 0;
  let deletions = 0;
  const out: string[] = [];
  for (const h of patch.hunks) {
    // An empty side has no lines: unified diff writes its start as 0.
    const oldStart = h.oldLines === 0 ? h.oldStart - 1 : h.oldStart;
    const newStart = h.newLines === 0 ? h.newStart - 1 : h.newStart;
    out.push(`@@ -${oldStart},${h.oldLines} +${newStart},${h.newLines} @@`);
    for (const l of h.lines) {
      if (l.startsWith('+')) additions++;
      else if (l.startsWith('-')) deletions++;
      out.push(l);
    }
  }
  if (patch.hunks.length === 0 && newText) {
    // No changes but asked for the whole file (the code viewer opening a file the MR does not touch): one hunk of
    // context lines, so the file still draws.
    const lines = newText.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    if (context >= lines.length) {
      out.push(`@@ -1,${lines.length} +1,${lines.length} @@`, ...lines.map((l) => ` ${l}`));
    }
  }
  return { ...base, diff: out.join('\n'), tooLarge: false, additions, deletions };
}
