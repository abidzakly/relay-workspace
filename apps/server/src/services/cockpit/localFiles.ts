import type { Dirent } from 'node:fs';
import { lstat, open, readdir, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, resolve, sep } from 'node:path';
import type { LocalDirListing } from '@relay/shared';
import { CockpitHostError } from './host';
import { expandHome, IS_WINDOWS } from '../../util/platform';

/**
 * Files on the host computer that a user `@`-mentions in a chat ("put this in `@~/Work/x/rules.md`"). Confined to the
 * workspace roots (`HOST_AGENT_WORKSPACE_ROOTS`, default `~/Work`) after realpath, so a symlink cannot lead out.
 * Folders above a root are listed too, but only the entries that lead to a root (`~/` shows `Work`, nothing else).
 */

const LIST_MAX = 200;
/** Never suggested: heavy or private, and never what someone means to mention. */
const SKIP = new Set(['.git', 'node_modules', '.DS_Store']);
export const LOCAL_TEXT_MAX = 64 * 1024;

const fold = (p: string) => (IS_WINDOWS ? p.toLowerCase() : p);
const inside = (child: string, parent: string): boolean => {
  const c = fold(child);
  const p = fold(parent);
  return c === p || c.startsWith(p.endsWith(sep) ? p : p + sep);
};

async function realRoots(roots: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  for (const r of roots) {
    try {
      out.push(await realpath(r));
    } catch {
      /* a root that does not exist allows nothing */
    }
  }
  return out;
}

/** `~/x` → absolute; refuses relative paths and NUL bytes. */
function absolute(raw: string): string | null {
  if (!raw || raw.includes('\0')) return null;
  const abs = expandHome(raw);
  return isAbsolute(abs) ? resolve(abs) : null;
}

/** Entries of one folder: all of them inside a root, only the ones leading to a root above it. */
export async function listLocalDir(
  rawDir: string,
  roots: readonly string[],
): Promise<LocalDirListing> {
  const abs = absolute(rawDir);
  if (!abs) return { status: 'not_allowed' };
  const rr = await realRoots(roots);
  // Outside every root (as typed, before symlinks): refuse without saying whether it exists.
  const near = (p: string) => rr.some((r) => inside(p, r) || inside(r, p));
  if (!near(abs) && !roots.some((r) => inside(abs, resolve(r)) || inside(resolve(r), abs)))
    return { status: 'not_allowed' };
  let real: string;
  try {
    real = await realpath(abs);
    if (!(await stat(real)).isDirectory()) return { status: 'not_found' };
  } catch {
    return { status: 'not_found' };
  }
  const within = rr.some((r) => inside(real, r));
  const above = rr.filter((r) => inside(r, real) && r !== real);
  if (!within && above.length === 0) return { status: 'not_allowed' };

  let names: Dirent[];
  try {
    names = await readdir(real, { withFileTypes: true });
  } catch {
    return { status: 'not_found' };
  }
  const entries: { name: string; dir: boolean }[] = [];
  for (const d of names) {
    if (SKIP.has(d.name)) continue;
    const full = join(real, d.name);
    let dir = d.isDirectory();
    if (d.isSymbolicLink()) {
      try {
        const target = await realpath(full);
        if (!rr.some((r) => inside(target, r) || inside(r, target))) continue;
        dir = (await stat(target)).isDirectory();
      } catch {
        continue;
      }
    } else if (!dir && !d.isFile()) continue;
    if (!within && !(dir && above.some((r) => inside(r, full)))) continue;
    entries.push({ name: d.name, dir });
  }
  entries.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
  return {
    status: 'ok',
    entries: entries.slice(0, LIST_MAX),
    truncated: entries.length > LIST_MAX,
  };
}

/** A text file inside a root, cut at `max` bytes. Refuses folders, binaries and paths outside the roots. */
export async function readLocalText(
  rawPath: string,
  roots: readonly string[],
  max = LOCAL_TEXT_MAX,
): Promise<{ path: string; content: string; truncated: boolean }> {
  const refuse = () =>
    new CockpitHostError('path_not_allowed', 'This file is not inside an allowed folder.', 403);
  const abs = absolute(rawPath);
  if (!abs) throw refuse();
  let real: string;
  try {
    real = await realpath(abs);
  } catch {
    throw new CockpitHostError('file_not_found', 'File not found.', 404);
  }
  const rr = await realRoots(roots);
  if (!rr.some((r) => inside(real, r))) throw refuse();
  const st = await lstat(real);
  if (!st.isFile()) throw new CockpitHostError('not_a_file', 'Not a regular file.', 422);
  const fh = await open(real, 'r');
  try {
    const len = Math.min(st.size, max);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, 0);
    if (buf.includes(0)) throw new CockpitHostError('binary_file', 'Binary file.', 415);
    return { path: real, content: buf.toString('utf8'), truncated: st.size > max };
  } finally {
    await fh.close();
  }
}
