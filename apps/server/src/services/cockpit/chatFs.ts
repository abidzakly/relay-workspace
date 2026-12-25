import { mkdir, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import type { ChatPickResult } from '@relay/shared';
import { expandHome, IS_WINDOWS } from '../../util/platform';
import { pickFolderNative } from './folderPicker';
import { CockpitHostError } from './host';
import { readAttachmentImage, type AttachmentImage } from './attachmentRead';

/**
 * Where chats may run on the host. Chats are not limited to the repo workspace roots: by default any folder in the
 * user's home (`HOST_AGENT_CHAT_ROOTS`, comma separated, `~/` allowed), minus folders that hold credentials.
 * Every path is checked on the host, with realpath, so a symlink cannot lead out.
 */

/** `HOST_AGENT_CHAT_ROOTS`, default the home folder. */
export function parseChatRoots(raw: string | undefined): string[] {
  const list = (raw?.trim() ? raw : '~')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => expandHome(s))
    .filter((s) => isAbsolute(s))
    .map((s) => resolve(s));
  return [...new Set(list)];
}

/** Folders a chat never runs in, under the home folder: keys, cloud logins, the OS keychain. */
const DENIED_IN_HOME = [
  '.ssh',
  '.gnupg',
  '.aws',
  '.azure',
  '.kube',
  '.docker',
  join('.config', 'gcloud'),
  join('.config', 'gh'),
  join('Library', 'Keychains'),
  join('AppData', 'Roaming', 'Microsoft', 'Credentials'),
  join('AppData', 'Roaming', 'Microsoft', 'Protect'),
  join('AppData', 'Local', 'Microsoft', 'Credentials'),
];

const fold = (p: string) => (IS_WINDOWS ? p.toLowerCase() : p);
const inside = (rawChild: string, rawParent: string): boolean => {
  const child = fold(rawChild);
  const parent = fold(rawParent);
  return child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
};

const refuse = () =>
  new CockpitHostError('chat_dir_not_allowed', 'Chats cannot run in this folder.', 403);

function deniedPaths(extra: readonly string[]): string[] {
  const home = homedir();
  return [...DENIED_IN_HOME.map((d) => join(home, d)), ...extra];
}

/** Lexical check before anything touches the disk (so a refused path is never created). */
function checkLexical(abs: string, roots: readonly string[], denied: readonly string[]): void {
  if (!roots.some((r) => inside(abs, r))) throw refuse();
  if (denied.some((d) => inside(abs, d))) throw refuse();
}

export interface ChatFsOptions {
  roots: readonly string[];
  /** Also refused: Relay's own data folder and the like. */
  denied?: readonly string[];
}

/**
 * The real path of a folder a chat may run in. `create` makes it (and missing parents) first; the path is checked
 * before and after, so neither a refused path nor a symlink out of the roots gets through.
 */
export async function ensureChatDir(
  rawPath: string,
  create: boolean,
  o: ChatFsOptions,
): Promise<string> {
  if (!rawPath || rawPath.includes('\0')) throw refuse();
  const abs = expandHome(rawPath.trim());
  if (!isAbsolute(abs)) {
    throw new CockpitHostError(
      'ws_path_not_absolute',
      'Path must be absolute (start with "/", a drive letter, or "~/").',
      400,
    );
  }
  const target = resolve(abs);
  const denied = deniedPaths(o.denied ?? []);
  const realRoots = (await Promise.all(o.roots.map((r) => realpath(r).catch(() => null)))).filter(
    (r): r is string => r !== null,
  );
  checkLexical(target, o.roots, denied);
  if (create) await mkdir(target, { recursive: true });
  let real: string;
  try {
    real = await realpath(target);
    if (!(await stat(real)).isDirectory()) throw refuse();
  } catch (e) {
    if (e instanceof CockpitHostError) throw e;
    throw new CockpitHostError('chat_dir_not_found', 'The folder does not exist.', 404);
  }
  const realDenied = await Promise.all(denied.map((d) => realpath(d).catch(() => d)));
  checkLexical(real, realRoots, realDenied);
  return real;
}

/** The folder dialog for a project, started in `start` (else the first root); the pick is checked like any path. */
export async function pickChatFolder(
  start: string | undefined,
  o: ChatFsOptions,
): Promise<ChatPickResult> {
  const from = start ? expandHome(start) : o.roots[0];
  const r = await pickFolderNative(from, 'Choose a folder for this project');
  if (r.status !== 'picked') return r;
  return { status: 'picked', path: await ensureChatDir(r.path, false, o) };
}

const safe = (s: string) =>
  s
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/^\.+/, '')
    .slice(-120) || 'attachment';

/**
 * A file sent with a chat message. Kept next to the chat's own record (removed with it), not in the user's folder.
 * `base` = the sessions folder; unset = the OS temp folder.
 */
export async function saveChatAttachment(
  base: string | undefined,
  sessionId: string,
  group: string,
  name: string,
  dataBase64: string,
): Promise<string> {
  if (!/^[0-9a-f-]{36}$/.test(sessionId)) throw refuse();
  const dir = base
    ? join(base, sessionId, 'attachments', safe(group))
    : join(tmpdir(), 'relay-chat-attachments', sessionId, safe(group));
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, safe(name));
  if (dirname(file) !== dir) throw refuse();
  await writeFile(file, Buffer.from(dataBase64, 'base64'), { mode: 0o600 });
  return file;
}

/** An image sent with a chat message, read back for the chat (only from that chat's attachments folder). */
export function readChatAttachment(
  base: string | undefined,
  sessionId: string,
  path: string,
): Promise<AttachmentImage> {
  if (!/^[0-9a-f-]{36}$/.test(sessionId)) throw refuse();
  const root = base
    ? join(base, sessionId, 'attachments')
    : join(tmpdir(), 'relay-chat-attachments', sessionId);
  return readAttachmentImage(root, path);
}
