import { createHash } from 'node:crypto';
import { lstat, readdir, realpath, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import type { ChatTranscriptEngine } from '@relay/shared';
import { expandHome } from '../../../util/platform';
import { ACCOUNTS_DIR } from '../accountHome';

/**
 * Where agent CLIs keep a conversation's transcript, on the computer the agents run on:
 *  - Claude: `<config>/projects/<cwd slug>/<id>.jsonl`, plus a `<id>/` folder beside it (subagents, big tool results).
 *    `<config>` is `~/.claude` or an account's `claude/` folder; a switch of account copies the file, so a chat can
 *    have a copy in several.
 *  - Cursor: `<home>/.cursor/chats/<md5 of the cwd>/<id>/` (a SQLite store). `<home>` is the real home or an account's.
 *  - Codex: `<CODEX_HOME>/sessions/YYYY/MM/DD/rollout-…-<id>.jsonl`.
 */

export const RESUME_ID_RE = /^[A-Za-z0-9-]{6,128}$/;

export interface TranscriptFile {
  engine: ChatTranscriptEngine;
  /** A file (Claude, Codex) or a folder (Claude's side folder, Cursor's chat). */
  path: string;
  bytes: number;
  mtimeMs: number;
}

export interface TranscriptRoots {
  /** Claude config folders: the default one and every account's. */
  claude: { dir: string; relay: boolean }[];
  /** Homes whose `.cursor/chats` may hold a chat. */
  cursor: { home: string; relay: boolean }[];
  codex: { dir: string; relay: boolean }[];
}

async function dirNames(path: string): Promise<string[]> {
  const list = await readdir(path, { withFileTypes: true }).catch(() => []);
  return list.filter((d) => d.isDirectory() && !d.isSymbolicLink()).map((d) => d.name);
}

async function fileNames(path: string): Promise<string[]> {
  const list = await readdir(path, { withFileTypes: true }).catch(() => []);
  return list.filter((d) => d.isFile()).map((d) => d.name);
}

/** The default CLI folders and every Relay account's (`~/.relay/agent-accounts/<id>/…`). */
export async function transcriptRoots(
  accountsDir: string = ACCOUNTS_DIR,
  home: string = homedir(),
): Promise<TranscriptRoots> {
  const accounts = await dirNames(accountsDir);
  return {
    claude: [
      { dir: process.env.CLAUDE_CONFIG_DIR?.trim() || join(home, '.claude'), relay: false },
      ...accounts.map((a) => ({ dir: join(accountsDir, a, 'claude'), relay: true })),
    ],
    cursor: [
      { home, relay: false },
      ...accounts.map((a) => ({ home: join(accountsDir, a, 'home'), relay: true })),
    ],
    codex: [
      { dir: process.env.CODEX_HOME?.trim() || join(home, '.codex'), relay: false },
      ...accounts.map((a) => ({ dir: join(accountsDir, a, 'codex'), relay: true })),
    ],
  };
}

/** Size of a file, or of every file under a folder (links not followed). */
export async function pathBytes(path: string): Promise<{ bytes: number; mtimeMs: number } | null> {
  const st = await lstat(path).catch(() => null);
  if (!st || st.isSymbolicLink()) return null;
  if (!st.isDirectory()) return { bytes: st.size, mtimeMs: st.mtimeMs };
  let bytes = 0;
  let mtimeMs = st.mtimeMs;
  const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    const sub = await pathBytes(join(path, e.name));
    if (!sub) continue;
    bytes += sub.bytes;
    mtimeMs = Math.max(mtimeMs, sub.mtimeMs);
  }
  return { bytes, mtimeMs };
}

async function add(out: TranscriptFile[], engine: ChatTranscriptEngine, path: string) {
  const s = await pathBytes(path);
  if (s) out.push({ engine, path, ...s });
}

/** Every transcript of one CLI conversation id, in any account. */
export async function findTranscripts(
  resumeId: string,
  roots: TranscriptRoots,
): Promise<TranscriptFile[]> {
  if (!RESUME_ID_RE.test(resumeId)) return [];
  const out: TranscriptFile[] = [];
  for (const { dir } of roots.claude) {
    const projects = join(dir, 'projects');
    for (const p of await dirNames(projects)) {
      const file = join(projects, p, `${resumeId}.jsonl`);
      if ((await lstat(file).catch(() => null))?.isFile()) {
        await add(out, 'claude', file);
        await add(out, 'claude', join(projects, p, resumeId));
      }
    }
  }
  for (const { home } of roots.cursor) {
    const chats = join(home, '.cursor', 'chats');
    for (const h of await dirNames(chats)) {
      if ((await dirNames(join(chats, h))).includes(resumeId)) {
        await add(out, 'cursor', join(chats, h, resumeId));
      }
    }
  }
  for (const { dir } of roots.codex) {
    const hit = await findCodex(join(dir, 'sessions'), resumeId, 4);
    if (hit) await add(out, 'codex', hit);
  }
  return out;
}

async function findCodex(root: string, id: string, depth: number): Promise<string | null> {
  if (depth < 0) return null;
  for (const f of await fileNames(root)) {
    if (f.startsWith('rollout-') && f.endsWith(`${id}.jsonl`)) return join(root, f);
  }
  for (const d of await dirNames(root)) {
    const hit = await findCodex(join(root, d), id, depth - 1);
    if (hit) return hit;
  }
  return null;
}

/** Claude's folder name for a cwd: every character outside `[A-Za-z0-9]` becomes `-`. */
export const claudeSlug = (cwd: string) => cwd.replace(/[^A-Za-z0-9]/g, '-');

/** Cursor's folder name for a cwd. */
export const cursorHash = (cwd: string) => createHash('md5').update(cwd).digest('hex');

/**
 * Transcripts Relay made that no kept chat uses: everything in a Relay account folder, and in the default folders
 * only those of a chat that ran in the chat home. Anything else (your own terminal or editor chats) is never listed.
 */
export async function leftoverTranscripts(
  roots: TranscriptRoots,
  inUse: ReadonlySet<string>,
  chatHome: string | undefined,
): Promise<TranscriptFile[]> {
  const out: TranscriptFile[] = [];
  // The chat home as typed and as its real path (a CLI may report either).
  const typed = chatHome ? resolve(expandHome(chatHome)) : null;
  const real = typed ? await realpath(typed).catch(() => null) : null;
  const homes = [...new Set([typed, real].filter((x): x is string => x !== null))];
  const slugs = homes.map(claudeSlug);
  const homeHashes = new Set<string>();
  for (const home of homes) {
    homeHashes.add(cursorHash(home));
    // Plain chats run in `<home>/chats/<day>-<id>`, projects in `<home>/<name>`.
    for (const d of await dirNames(home)) {
      homeHashes.add(cursorHash(join(home, d)));
      for (const e of await dirNames(join(home, d))) homeHashes.add(cursorHash(join(home, d, e)));
    }
  }
  const inHome = (p: string) => slugs.some((s) => p === s || p.startsWith(`${s}-`));

  for (const { dir, relay } of roots.claude) {
    const projects = join(dir, 'projects');
    for (const p of await dirNames(projects)) {
      if (!relay && !inHome(p)) continue;
      for (const f of await fileNames(join(projects, p))) {
        if (!f.endsWith('.jsonl')) continue;
        const id = f.slice(0, -'.jsonl'.length);
        if (!RESUME_ID_RE.test(id) || inUse.has(id)) continue;
        await add(out, 'claude', join(projects, p, f));
        await add(out, 'claude', join(projects, p, id));
      }
    }
  }
  for (const { home: h, relay } of roots.cursor) {
    const chats = join(h, '.cursor', 'chats');
    for (const hash of await dirNames(chats)) {
      if (!relay && !homeHashes.has(hash)) continue;
      for (const id of await dirNames(join(chats, hash))) {
        if (!RESUME_ID_RE.test(id) || inUse.has(id)) continue;
        await add(out, 'cursor', join(chats, hash, id));
      }
    }
  }
  return out;
}

/** Every root a transcript may be removed under. */
export function removableRoots(roots: TranscriptRoots): string[] {
  return [
    ...roots.claude.map((r) => join(r.dir, 'projects')),
    ...roots.cursor.map((r) => join(r.home, '.cursor', 'chats')),
    ...roots.codex.map((r) => join(r.dir, 'sessions')),
  ];
}

/** Removes a transcript file or folder, only when it is strictly inside one of `allowed` and not a link. */
export async function removeTranscript(path: string, allowed: readonly string[]): Promise<void> {
  const st = await lstat(path).catch(() => null);
  if (!st) return;
  if (st.isSymbolicLink()) throw new Error('symlink, not removed');
  const real = await realpath(path);
  const ok = await Promise.all(
    allowed.map(async (root) => {
      const r = await realpath(root).catch(() => null);
      return r !== null && real.startsWith(r + sep);
    }),
  );
  if (!ok.some(Boolean)) throw new Error('outside the agent transcript folders');
  await rm(real, { recursive: true, force: true });
}
