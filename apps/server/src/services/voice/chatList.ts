/**
 * Cockpit chats as Jarvis finds them by name: a chat's title, its workspace's name, its chat project (the sidebar
 * folder) or its folder's last segment. "Relay Company" matches `relay-company`. Pure; the tools fetch the lists.
 */

type Obj = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const o = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});

/** Lowercase letters and digits only: case, spaces, dashes and underscores do not count. */
export const loose = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

export interface ChatRow {
  id: string;
  title: string;
  /** The workspace or chat project it is listed under in the sidebar. */
  folder: string | null;
  /** Every name it can be found by (workspace, project, folder). */
  names: string[];
  state: string | null;
  /** It waits on a plan, questions or a permission. */
  waitingCard: boolean;
  planning: boolean;
  at: number;
}

const base = (p: string): string => p.replace(/\/+$/, '').split('/').pop() ?? p;

export function chatRows(
  sessions: Obj[],
  workspaces: Obj[],
  projects: Obj[],
  self?: string,
): ChatRow[] {
  const ws = new Map(workspaces.map((w) => [str(w.id), w]));
  const pj = new Map(projects.map((p) => [str(p.id), p]));
  return sessions.flatMap((s) => {
    const id = str(s.id);
    if (!id || id === self) return [];
    const chat = o(s.chat);
    const w = ws.get(str(s.workspaceId));
    const p = pj.get(str(chat.projectId));
    const names = [
      str(p?.name),
      str(w?.name),
      str(chat.dir) ? base(str(chat.dir)!) : null,
      str(w?.absPath) ? base(str(w!.absPath)!) : null,
      str(p?.path) ? base(str(p!.path)!) : null,
    ].filter((n): n is string => !!n);
    return [
      {
        id,
        title: str(s.title) ?? '',
        folder: names[0] ?? null,
        names: [...new Set(names)],
        state: str(s.state),
        waitingCard: s.waiting === true && s.asking !== false,
        planning: s.planning === true,
        at: Math.max(
          typeof s.lastOutputAt === 'number' ? s.lastOutputAt : 0,
          typeof s.startedAt === 'number' ? s.startedAt : 0,
        ),
      },
    ];
  });
}

/** Chats whose workspace/folder name matches (loosely, either way round). */
export function inFolder(rows: ChatRow[], name: string): ChatRow[] {
  const want = loose(name);
  if (!want) return [];
  return rows.filter((r) => r.names.some((n) => loose(n) === want || loose(n).includes(want)));
}

/** Chats whose title matches loosely. */
export function byTitle(rows: ChatRow[], q: string): ChatRow[] {
  const want = loose(q);
  return want ? rows.filter((r) => loose(r.title).includes(want)) : [];
}

export const newestFirst = (rows: ChatRow[]): ChatRow[] => [...rows].sort((a, b) => b.at - a.at);

/** The folder names there are, for "which one did you mean". */
export const folderNames = (rows: ChatRow[]): string[] =>
  [...new Set(rows.flatMap((r) => (r.folder ? [r.folder] : [])))].sort();
