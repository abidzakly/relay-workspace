import { readFile, writeFile } from 'node:fs/promises';
import type { PickOp, PickOpResult } from '@relay/shared';
import { CockpitHostError } from './host';
import { git, guardFile } from './workspaceFs';

/**
 * Promote's git steps in a pick worktree (Cockpit's worktree of the repo's workspace). Each op runs fixed arguments;
 * shas, paths and branch names were validated by `PickOpSchema`, and every path is re-checked to stay inside the
 * worktree. Never forces a push, never rewrites history beyond the pick branch itself.
 */

export const SHOW_MAX = 400 * 1024;
/** `git status --porcelain` codes of an unmerged path. */
const UNMERGED = new Set(['UU', 'AA', 'DD', 'AU', 'UA', 'DU', 'UD']);
const NO_EDITOR = { GIT_EDITOR: 'true', GIT_MERGE_AUTOEDIT: 'no' };

export async function conflicts(cwd: string): Promise<string[]> {
  const out = await git(cwd, ['status', '--porcelain=v1', '-z']);
  const files: string[] = [];
  for (const entry of out.split('\0')) {
    if (entry.length < 4) continue;
    if (UNMERGED.has(entry.slice(0, 2))) files.push(entry.slice(3));
  }
  return files;
}

async function inProgress(cwd: string): Promise<boolean> {
  const out = await git(cwd, ['rev-parse', '-q', '--verify', 'CHERRY_PICK_HEAD'], {
    allowExit: [1],
  });
  return out.trim() !== '';
}

const head = async (cwd: string) => (await git(cwd, ['rev-parse', 'HEAD'])).trim();

export async function showSide(
  cwd: string,
  stage: 1 | 2 | 3,
  file: string,
): Promise<string | null> {
  const out = await git(cwd, ['show', `:${stage}:${file}`], { allowExit: [128] }).catch(() => null);
  if (out === null || out === '') return out === '' ? '' : null;
  return out.length > SHOW_MAX ? out.slice(0, SHOW_MAX) : out;
}

/** Sets the version in package.json / pubspec.yaml without reformatting the rest of the file. */
export function setVersion(
  file: 'package.json' | 'pubspec.yaml',
  text: string,
  to: string,
): string {
  if (file === 'package.json') {
    const re = /("version"\s*:\s*")[^"]*(")/;
    if (!re.test(text))
      throw new CockpitHostError('version_missing', 'package.json has no "version".', 422);
    return text.replace(re, `$1${to}$2`);
  }
  const re = /^(version:\s*)(["']?)[^\s"'#]+(\2)/m;
  if (!re.test(text))
    throw new CockpitHostError('version_missing', 'pubspec.yaml has no version line.', 422);
  return text.replace(re, `$1$2${to}$3`);
}

export async function runPickOp(cwd: string, op: PickOp): Promise<PickOpResult> {
  switch (op.op) {
    case 'parents': {
      const line = (await git(cwd, ['rev-list', '--parents', '-n', '1', op.sha])).trim();
      return { parents: Math.max(line.split(/\s+/).length - 1, 0) };
    }
    case 'pick': {
      const args = ['cherry-pick', '-x', ...(op.mainline ? ['-m', '1'] : []), op.sha];
      try {
        await git(cwd, args, { env: NO_EDITOR, timeoutMs: 120_000 });
        return { state: 'picked', head: await head(cwd) };
      } catch (e) {
        const files = await conflicts(cwd);
        if (files.length > 0) return { state: 'conflict', conflicts: files };
        // Nothing to apply: the change is already there. Leave no half-done pick behind.
        if (await inProgress(cwd)) {
          await git(cwd, ['cherry-pick', '--skip'], { env: NO_EDITOR }).catch(() => undefined);
          return { state: 'empty', head: await head(cwd) };
        }
        throw e;
      }
    }
    case 'conflicts':
      return { conflicts: await conflicts(cwd), inProgress: await inProgress(cwd) };
    case 'take': {
      await guardFile(cwd, op.file, false);
      if (op.side !== 'edited') {
        await git(cwd, ['checkout', `--${op.side}`, '--', op.file]).catch(async () => {
          // A side that deleted the file: taking it means removing the file.
          await git(cwd, ['rm', '-q', '--', op.file]);
        });
      }
      await git(cwd, ['add', '-A', '--', op.file]);
      return { conflicts: await conflicts(cwd) };
    }
    case 'continue': {
      const left = await conflicts(cwd);
      if (left.length > 0) return { state: 'conflict', conflicts: left };
      try {
        await git(cwd, ['cherry-pick', '--continue'], { env: NO_EDITOR });
      } catch (e) {
        // Resolved to exactly what the branch already had: an empty pick. Skip it rather than commit nothing.
        if (await inProgress(cwd)) {
          await git(cwd, ['cherry-pick', '--skip'], { env: NO_EDITOR });
          return { state: 'empty', head: await head(cwd) };
        }
        throw e;
      }
      return { state: 'picked', head: await head(cwd) };
    }
    case 'skip':
      await git(cwd, ['cherry-pick', '--skip'], { env: NO_EDITOR });
      return { state: 'skipped', head: await head(cwd) };
    case 'abort':
      if (await inProgress(cwd)) await git(cwd, ['cherry-pick', '--abort']);
      return { state: 'aborted' };
    case 'bump': {
      const abs = await guardFile(cwd, op.file, true);
      const before = await readFile(abs, 'utf8');
      const after = setVersion(op.file, before, op.to);
      if (after === before) return { state: 'bumped', head: await head(cwd) };
      await writeFile(abs, after, 'utf8');
      await git(cwd, ['add', '--', op.file]);
      await git(cwd, ['commit', '-q', '-m', op.message, '--', op.file]);
      return { state: 'bumped', head: await head(cwd) };
    }
    case 'push':
      await git(cwd, ['push', '-u', 'origin', `refs/heads/${op.branch}:refs/heads/${op.branch}`], {
        timeoutMs: 180_000,
      });
      return { state: 'pushed', head: await head(cwd) };
    case 'show': {
      const abs = await guardFile(cwd, op.file, false);
      const working = await readFile(abs, 'utf8').catch(() => null);
      return {
        base: await showSide(cwd, 1, op.file),
        ours: await showSide(cwd, 2, op.file),
        theirs: await showSide(cwd, 3, op.file),
        working:
          working !== null && working.length > SHOW_MAX ? working.slice(0, SHOW_MAX) : working,
      };
    }
  }
}
