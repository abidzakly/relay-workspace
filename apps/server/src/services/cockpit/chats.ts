import { randomBytes } from 'node:crypto';
import {
  CHAT_WORKSPACE_ID,
  ChatProjectSchema,
  DEFAULT_CHAT_HOME,
  type ChatConfigView,
  type ChatPickResult,
  type ChatProject,
  type ChatProjectCreate,
  type ChatSessionPatch,
  type ChatStart,
  type CockpitSession,
} from '@relay/shared';
import { z } from 'zod';
import type { EventBus } from '../../sync/eventBus';
import { CockpitHostError, type CockpitHost } from './host';
import type { CockpitSessionService } from './sessionService';

/**
 * Cockpit chats on the server: the chat home (where plain chats and new project folders go), the projects, and
 * starting a chat. Kept as settings state (no table): `cockpit.chatHome`, `cockpit.chatProjects`. The chat itself
 * (title, pin, project) lives with the session on the host.
 */

export const CHAT_HOME_STATE = 'cockpit.chatHome';
export const CHAT_PROJECTS_STATE = 'cockpit.chatProjects';
const MAX_PROJECTS = 200;

export interface ChatServiceDeps {
  host: CockpitHost;
  sessions: CockpitSessionService;
  getState: <T>(name: string) => T | undefined;
  setState: (name: string, value: unknown) => void;
  bus?: EventBus;
  now?: () => number;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'project';

/** A folder name from a project name: what the user typed, minus characters no OS allows. */
const folderName = (s: string) =>
  s
    .replace(/[<>:"/\\|?*]/g, ' ')
    .split('')
    .filter((c) => c.charCodeAt(0) >= 32)
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 60) || 'Project';

/** `a` + `/` + `b`, keeping `~` and a Windows drive as they are (the host resolves them). */
const joinPath = (a: string, b: string) => `${a.replace(/[\\/]+$/, '')}/${b}`;

export class ChatService {
  constructor(private readonly d: ChatServiceDeps) {}

  private changed(): void {
    try {
      this.d.bus?.emit({ type: 'cockpit.changed', what: 'chats' });
    } catch {
      /* cosmetic */
    }
  }

  private fs<T>(op: Parameters<NonNullable<CockpitHost['chatFs']>>[0]): Promise<T> {
    if (!this.d.host.chatFs) {
      throw new CockpitHostError(
        'host_agent_outdated',
        'Update the host agent (restart `pnpm agent`) to use chats.',
        501,
      );
    }
    return this.d.host.chatFs(op) as Promise<T>;
  }

  home(): string {
    return this.d.getState<string>(CHAT_HOME_STATE) ?? DEFAULT_CHAT_HOME;
  }

  projects(): ChatProject[] {
    const raw = this.d.getState<unknown>(CHAT_PROJECTS_STATE);
    const p = z.array(ChatProjectSchema).safeParse(raw);
    return p.success ? p.data : [];
  }

  private saveProjects(list: ChatProject[]): void {
    this.d.setState(CHAT_PROJECTS_STATE, list);
    this.changed();
  }

  async config(): Promise<ChatConfigView> {
    let roots: string[] = [];
    let supported = Boolean(this.d.host.chatFs);
    if (supported) {
      try {
        roots = (await this.fs<{ roots: string[] }>({ op: 'roots' })).roots;
      } catch (e) {
        // An agent from before chats answers 404.
        if (e instanceof CockpitHostError && e.status === 404) supported = false;
        else throw e;
      }
    }
    return { home: this.home(), roots, projects: this.projects(), supported };
  }

  /** The chat home must be a folder chats may use; it is made when missing. */
  async setHome(home: string): Promise<{ home: string }> {
    const { path } = await this.fs<{ path: string }>({ op: 'ensure', path: home, create: true });
    this.d.setState(CHAT_HOME_STATE, path);
    this.changed();
    return { home: path };
  }

  pick(start?: string): Promise<ChatPickResult> {
    return this.fs<ChatPickResult>({ op: 'pick', start: start ?? this.home() });
  }

  private project(id: string): ChatProject {
    const p = this.projects().find((x) => x.id === id);
    if (!p) throw new CockpitHostError('project_not_found', 'Unknown project.', 404);
    return p;
  }

  async createProject(input: ChatProjectCreate): Promise<ChatProject> {
    const list = this.projects();
    if (list.length >= MAX_PROJECTS) {
      throw new CockpitHostError('too_many_projects', 'Too many projects.', 409);
    }
    const target = input.create
      ? joinPath(input.path ?? this.home(), folderName(input.name))
      : input.path!;
    const { path } = await this.fs<{ path: string }>({
      op: 'ensure',
      path: target,
      create: input.create,
    });
    const same = list.find((p) => p.path === path);
    if (same) return same;
    let id = slug(input.name);
    for (let i = 2; list.some((p) => p.id === id); i++) id = `${slug(input.name)}-${i}`;
    const project: ChatProject = {
      id,
      name: input.name,
      path,
      createdAt: (this.d.now ?? Date.now)(),
    };
    this.saveProjects([...list, project]);
    return project;
  }

  renameProject(id: string, name: string): ChatProject {
    const list = this.projects();
    const p = this.project(id);
    const next = { ...p, name };
    this.saveProjects(list.map((x) => (x.id === id ? next : x)));
    return next;
  }

  /** Takes the project off the list; its folder and its chats stay (the chats show up without a project). */
  async removeProject(id: string): Promise<void> {
    this.project(id);
    this.saveProjects(this.projects().filter((p) => p.id !== id));
    for (const s of await this.d.sessions.list()) {
      if (s.chat?.projectId === id) {
        await this.d.sessions.updateChat(s.id, { projectId: null }).catch(() => undefined);
      }
    }
  }

  /** A new chat: in the project's folder, or in a fresh folder of its own under the chat home. */
  async start(input: ChatStart, internal: { relay?: boolean } = {}): Promise<CockpitSession> {
    const project = input.projectId ? this.project(input.projectId) : null;
    const day = new Date((this.d.now ?? Date.now)()).toISOString().slice(0, 10);
    const target = project
      ? project.path
      : joinPath(joinPath(this.home(), 'chats'), `${day}-${randomBytes(3).toString('hex')}`);
    const { path } = await this.fs<{ path: string }>({
      op: 'ensure',
      path: target,
      create: !project,
    });
    const s = await this.d.sessions.start(
      {
        workspaceId: CHAT_WORKSPACE_ID,
        kind: input.kind ?? this.d.sessions.preferredKind(),
        ...(input.model ? { model: input.model } : {}),
        ...(input.accountId ? { accountId: input.accountId } : {}),
        ...(input.figmaWrite ? { figma: { write: true } } : {}),
        // Not part of `ChatStart` (it comes from HTTP): only server code, the voice assistant, asks for these.
        ...(internal.relay ? { relay: true } : {}),
      },
      undefined,
      { dir: path, ...(project ? { projectId: project.id } : {}) },
    );
    // Agents start in plan mode; a chat in Chat (read-only) or Allow everything switches before its first message
    // (kept, so a resume starts the same).
    if (input.mode && input.mode !== 'plan') {
      await this.d.sessions
        .input(s.id, JSON.stringify({ type: 'mode', mode: input.mode }))
        .catch(() => undefined);
    }
    this.changed();
    return s;
  }

  async update(id: string, patch: ChatSessionPatch): Promise<CockpitSession> {
    if (patch.projectId) this.project(patch.projectId);
    const s = await this.d.sessions.updateChat(id, patch);
    this.changed();
    return s;
  }
}
