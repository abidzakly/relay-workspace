import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { git, guardFile } from './workspaceFs';

/**
 * The user's standing rules for agents, carried into every workspace: `CLAUDE.local.md` for Claude Code, a Cursor
 * rule for cursor-agent and `GEMINI.md` for Antigravity (agy also reads `AGENTS.md`, which repos often track, so its
 * own file is used). All are listed in `.git/info/exclude`, so they are never committed and `.gitignore` stays
 * untouched. Safe to repeat: nothing is written when a file is already up to date.
 */

export const AGENT_RULES = `# Tests: skip for now
Until the user says otherwise:
- Do not create, update, or run tests.
- Do not check whether a failure already exists on HEAD or the base branch. Skip worktree, stash, or checkout comparisons for this purpose.
- Do not re-check files or results already established in the session unless they have changed.
- Typecheck, lint, and running the app are still allowed when the task needs them.
- In reports and PR descriptions, say plainly that tests were not run. Never imply they passed.
`;

/**
 * Project folders the user keeps untracked in their main checkout (the agent prompt points at `ruleset/`, see
 * threadPrompt RULESET_FILES). A worktree does not get them from git, so they are mirrored in from the main checkout.
 */
const LOCAL_DIRS = ['ruleset', 'docs'];

const CLAUDE_FILE = 'CLAUDE.local.md';
const GEMINI_FILE = 'GEMINI.md';
// The marker names keep the name from before the rename to Relay, so blocks already written into workspaces are found.
const CURSOR_FILE = '.cursor/rules/core-dashboard-no-tests.mdc';
const BEGIN = '<!-- core-dashboard:agent-rules -->';
const END = '<!-- /core-dashboard:agent-rules -->';
const CURSOR_RULE = `---
description: Standing rules from Relay
alwaysApply: true
---

${AGENT_RULES}`;

/** `existing` with the rules block added or refreshed; everything else in the file is kept. Pure. */
export function withRulesBlock(existing: string | null): string {
  const block = `${BEGIN}\n${AGENT_RULES}${END}\n`;
  if (!existing) return block;
  const start = existing.indexOf(BEGIN);
  const end = existing.indexOf(END, start);
  if (start !== -1 && end !== -1) {
    return `${existing.slice(0, start)}${block}${existing.slice(end + END.length).replace(/^\n/, '')}`;
  }
  return `${existing.replace(/\n*$/, '\n\n')}${block}`;
}

/** `content` plus any of `patterns` it lacks as a whole line. Pure. */
export function withExcludes(content: string, patterns: readonly string[]): string {
  const lines = new Set(content.split('\n').map((l) => l.trim()));
  const missing = patterns.filter((p) => !lines.has(p));
  if (missing.length === 0) return content;
  const base = content && !content.endsWith('\n') ? `${content}\n` : content;
  return `${base}${missing.join('\n')}\n`;
}

async function writeIfChanged(abs: string, content: string): Promise<void> {
  const current = await readFile(abs, 'utf8').catch(() => null);
  if (current === content) return;
  const tmp = `${abs}.cockpit-${process.pid}-${Date.now()}`;
  await writeFile(tmp, content, 'utf8');
  await rename(tmp, abs);
}

/** The repository's main checkout (the first entry of `git worktree list`), or null when it cannot be read. */
async function mainCheckout(cwd: string): Promise<string | null> {
  const out = await git(cwd, ['worktree', 'list', '--porcelain']);
  const first = out.split('\n').find((l) => l.startsWith('worktree '));
  return first ? realpath(first.slice('worktree '.length)).catch(() => null) : null;
}

/**
 * Mirrors LOCAL_DIRS from the main checkout into a worktree on every call, so edits to the ruleset reach agents already
 * working there. A folder the repository tracks is left alone: the checkout has it. Best effort per folder: a failed
 * copy never blocks a session. Returns the folders now present as copies, to be excluded from git.
 */
async function syncLocalDirs(cwd: string): Promise<string[]> {
  const source = await mainCheckout(cwd).catch(() => null);
  if (!source || source === (await realpath(cwd))) return [];
  const copied: string[] = [];
  for (const dir of LOCAL_DIRS) {
    const src = join(source, dir);
    if (!existsSync(src)) continue;
    if ((await git(cwd, ['ls-files', '--', dir])).trim().length > 0) continue;
    const dest = join(cwd, dir);
    const tmp = `${dest}.relay-tmp-${process.pid}`;
    try {
      await rm(tmp, { recursive: true, force: true });
      await cp(src, tmp, { recursive: true });
      await rm(dest, { recursive: true, force: true });
      await rename(tmp, dest);
      copied.push(dir);
    } catch {
      await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
      if (existsSync(dest)) copied.push(dir);
    }
  }
  return copied;
}

/** Puts the rules into the workspace. A file the repository already tracks is left alone: editing it could be committed. */
export async function ensureAgentRules(cwd: string): Promise<void> {
  // Excluded first, so the files never show up as untracked in a checkpoint or `git status`.
  const excludePath = resolve(
    cwd,
    (await git(cwd, ['rev-parse', '--git-path', 'info/exclude'])).trim(),
  );
  await mkdir(dirname(excludePath), { recursive: true });
  const exclude = await readFile(excludePath, 'utf8').catch(() => '');
  const copied = await syncLocalDirs(cwd);
  await writeIfChanged(
    excludePath,
    withExcludes(exclude, [
      `/${CLAUDE_FILE}`,
      `/${CURSOR_FILE}`,
      `/${GEMINI_FILE}`,
      ...copied.map((d) => `/${d}/`),
    ]),
  );

  const tracked = (rel: string) =>
    git(cwd, ['ls-files', '--', rel]).then((out) => out.trim().length > 0);

  for (const file of [CLAUDE_FILE, GEMINI_FILE]) {
    if (await tracked(file)) continue;
    const abs = await guardFile(cwd, file, false);
    await writeIfChanged(abs, withRulesBlock(await readFile(abs, 'utf8').catch(() => null)));
  }
  if (!(await tracked(CURSOR_FILE))) {
    await mkdir(resolve(cwd, dirname(CURSOR_FILE)), { recursive: true });
    await writeIfChanged(await guardFile(cwd, CURSOR_FILE, false), CURSOR_RULE);
  }
}
