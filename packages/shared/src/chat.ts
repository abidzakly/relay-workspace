import { z } from 'zod';
import { AgentKindSchema } from './ai';
import { EpochMsSchema } from './common';

/**
 * Cockpit chats: agent sessions that are not tied to a registered repo workspace. A chat runs in a project's folder, or
 * in a scratch folder of its own under the chat home, anywhere the host allows (`HOST_AGENT_CHAT_ROOTS`, default the
 * home folder). Like the Claude Code CLI, the agent may read and change files in that folder.
 */

/** The `workspaceId` every chat session carries. Never a real workspace id: those never contain `--`. */
export const CHAT_WORKSPACE_ID = 'relay--chats';

export const ChatProjectIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/);

/** What makes a session a chat, kept with the session on the host. */
export const ChatMetaSchema = z.object({
  /** The folder the agent runs in (real path on the host). */
  dir: z.string().min(1).max(1024),
  projectId: ChatProjectIdSchema.optional(),
  pinned: z.boolean().optional(),
  /** `draft` = a name from the start of the first message while AI names it; `user` = renamed by hand: auto-naming leaves it alone. */
  titleSource: z.enum(['draft', 'auto', 'user']).optional(),
});
export type ChatMeta = z.infer<typeof ChatMetaSchema>;

/** A project: a named folder whose chats are listed together. Removing one never deletes the folder. */
export const ChatProjectSchema = z.object({
  id: ChatProjectIdSchema,
  name: z.string().min(1).max(60),
  path: z.string().min(1).max(1024),
  createdAt: EpochMsSchema,
});
export type ChatProject = z.infer<typeof ChatProjectSchema>;

/**
 * A new project. `create: true` makes a new folder named after the project inside `path` (unset = the chat home);
 * `create: false` uses `path` as it is.
 */
export const ChatProjectCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    path: z.string().trim().min(1).max(1024).optional(),
    create: z.boolean().default(false),
  })
  .strict()
  .refine((b) => b.create || b.path, { message: 'path is required', path: ['path'] });
export type ChatProjectCreate = z.infer<typeof ChatProjectCreateSchema>;

export const ChatProjectPatchSchema = z.object({ name: z.string().trim().min(1).max(60) }).strict();

/** A new chat: in a project's folder, or (no project) in a fresh scratch folder under the chat home. */
export const ChatStartSchema = z
  .object({
    projectId: ChatProjectIdSchema.optional(),
    kind: AgentKindSchema.optional(),
    model: z
      .string()
      .regex(/^[a-z0-9.-]{1,64}$/i)
      .optional(),
    accountId: z.string().max(64).optional(),
    /** "Agent may edit Figma": a Claude chat also gets the Figma bridge edit tools (each call still asks the user). */
    figmaWrite: z.boolean().optional(),
    /**
     * How the agent starts: `ask` reads and answers without changing anything (a plain chat), `acceptEdits` acts
     * directly, `plan` brings a plan first. Unset = `plan`. The same values as `CONVERSATION_MODES` (not imported:
     * `cockpit.ts` imports this file).
     */
    mode: z.enum(['ask', 'plan', 'acceptEdits']).optional(),
  })
  .strict();
export type ChatStart = z.infer<typeof ChatStartSchema>;

/** Rename, pin or move a chat. `projectId: null` takes it out of its project (its folder stays the same). */
export const ChatSessionPatchSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    pinned: z.boolean().optional(),
    projectId: ChatProjectIdSchema.nullable().optional(),
    /** Clears "Not shipped" / PR warnings until the next edit or PR. */
    ship: z.object({ doneAt: z.number().int().nonnegative() }).strict().optional(),
  })
  .strict();
export type ChatSessionPatch = z.infer<typeof ChatSessionPatchSchema>;

/** Settings → Cockpit → Chats. `home`: where plain chats and new project folders are kept (`~` allowed). */
export const ChatSettingsSchema = z.object({ home: z.string().trim().min(1).max(1024) }).strict();
export type ChatSettings = z.infer<typeof ChatSettingsSchema>;
export const DEFAULT_CHAT_HOME = '~/Relay';

export interface ChatConfigView {
  home: string;
  /** Where chats may run, as the host allows them. Empty when the host is too old for chats. */
  roots: string[];
  projects: ChatProject[];
  /** False when the host agent predates chats. */
  supported: boolean;
}

/** The host side of chats: folder checks, the folder dialog, files sent with a message. */
export type ChatFsOp =
  | { op: 'roots' }
  | { op: 'pick'; start?: string | undefined }
  | { op: 'ensure'; path: string; create: boolean }
  | { op: 'attach'; sessionId: string; group: string; name: string; dataBase64: string }
  /** An image sent with a chat message, read back: `{ dataBase64, mime }`. */
  | { op: 'read'; sessionId: string; path: string };

export type ChatPickResult =
  | { status: 'picked'; path: string }
  | { status: 'cancelled' }
  | { status: 'unsupported'; reason: string };

export const ChatFsOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('roots') }),
  z.object({ op: z.literal('pick'), start: z.string().min(1).max(1024).optional() }),
  z.object({ op: z.literal('ensure'), path: z.string().min(1).max(1024), create: z.boolean() }),
  z.object({
    op: z.literal('attach'),
    sessionId: z.string().regex(/^[0-9a-f-]{36}$/),
    group: z.string().regex(/^[0-9a-f]{8,64}$/i),
    name: z.string().min(1).max(255),
    dataBase64: z
      .string()
      .min(1)
      .max(7 * 1024 * 1024),
  }),
  z.object({
    op: z.literal('read'),
    sessionId: z.string().regex(/^[0-9a-f-]{36}$/),
    path: z.string().min(1).max(4096),
  }),
]);

/** Agent Reach on the host: reads links an agent's web fetch cannot (`agentReach.ts`). */
export interface AgentReachStatus {
  installed: boolean;
  version: string | null;
  channels: { name: string; level: string; login: boolean }[];
  /** An install or update is running. */
  installing: boolean;
}

export interface AgentReachInstallResult {
  ok: boolean;
  /** The installer's output, cut to its end. */
  log: string;
  status: AgentReachStatus;
}
