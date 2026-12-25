import { z } from 'zod';
import { AGENT_KINDS, AgentEffortSchema, AgentKindSchema, type AgentKind } from './ai';
import { AccountRunSchema, AutoSwitchSchema, type AutoSwitch } from './agentAccounts';
import { ChatMetaSchema } from './chat';
import { ChatShipSchema } from './chatShip';
import { EpochMsSchema, FlavorSchema, RepoIdSchema } from './common';

/** Mobile Dev Cockpit shared shapes. */

export const WorkspaceIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);

export const WORKSPACE_COLORS = [
  'amber',
  'emerald',
  'sky',
  'violet',
  'rose',
  'lime',
  'orange',
  'teal',
] as const;
export const WorkspaceColorSchema = z.enum(WORKSPACE_COLORS);
export type WorkspaceColor = z.infer<typeof WorkspaceColorSchema>;

export const WorkspaceSchema = z.object({
  id: WorkspaceIdSchema,
  name: z.string().min(1).max(60),
  /** Absolute path on the Mac (validated by the host against HOST_AGENT_WORKSPACE_ROOTS). */
  absPath: z.string().min(1).max(1024),
  repoId: RepoIdSchema.nullable(),
  defaultBase: z.string().min(1).max(200),
  color: WorkspaceColorSchema,
  createdAt: EpochMsSchema,
  /** 'worktree' = a git worktree of `parentId`, made so several cards can run agents at once. */
  kind: z.enum(['repo', 'worktree']).default('repo'),
  parentId: WorkspaceIdSchema.nullable().default(null),
});
export type Workspace = z.infer<typeof WorkspaceSchema>;

export const WorkspaceCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    absPath: z.string().trim().min(1).max(1024),
    repoId: RepoIdSchema.nullable().default(null),
    defaultBase: z.string().trim().min(1).max(200).default('main'),
    color: WorkspaceColorSchema.optional(),
  })
  .strict();
export type WorkspaceCreate = z.infer<typeof WorkspaceCreateSchema>;

/**
 * "Choose folder…" in Settings > Workspaces: the computer's own folder dialog, opened on the host. `picked` carries
 * what git says about the folder so the form can fill in the repo and base branch. `unsupported` = no dialog here
 * (no desktop session, an OS without one, an older host agent): type the path instead.
 */
export type FolderPickResult =
  | { status: 'picked'; path: string; branch: string | null; origin: string | null }
  | { status: 'cancelled' }
  | { status: 'unsupported'; reason: string };

export const WsStatusSchema = z.object({
  branch: z.string().nullable(),
  upstream: z.string().nullable(),
  ahead: z.number().int(),
  behind: z.number().int(),
  head: z.string().nullable(),
  dirty: z.array(z.object({ path: z.string(), code: z.string() })),
});
export type WsStatusView = z.infer<typeof WsStatusSchema>;

/** A shell command the user runs by hand in a workspace (Cockpit run bar), e.g. a push the agent could not do. */
export const WsRunBodySchema = z.object({ command: z.string().trim().min(1).max(4000) });
export const WsRunResultSchema = z.object({
  command: z.string(),
  /** null when the process was killed (timeout). */
  exitCode: z.number().int().nullable(),
  /** stdout and stderr, interleaved as they came. */
  output: z.string(),
  timedOut: z.boolean(),
  truncated: z.boolean(),
  ms: z.number().int(),
});
export type WsRunResult = z.infer<typeof WsRunResultSchema>;

export const WsFileSchema = z.object({
  path: z.string(),
  content: z.string(),
  hash: z.string(),
  size: z.number(),
});
export type WsFile = z.infer<typeof WsFileSchema>;

export const WsFileWriteSchema = z
  .object({
    path: z.string().min(1).max(1024),
    content: z.string().max(1024 * 1024),
    /** Hash read before editing; null = new file. */
    expectedHash: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .nullable(),
  })
  .strict();

// ───────────────────────────── sessions ─────────────────────────────

export const SESSION_KINDS = [...AGENT_KINDS, 'shell', 'web', 'flutter'] as const;
export const SessionKindSchema = z.enum(SESSION_KINDS);
export type SessionKind = z.infer<typeof SessionKindSchema>;

export const SESSION_STATES = ['running', 'idle', 'exited'] as const;

/** Agents shown as a conversation document (stream-json) rather than a terminal. */
export const isConversationKind = (kind: SessionKind): kind is AgentKind =>
  (AGENT_KINDS as readonly string[]).includes(kind);

/**
 * An agent session (any `AGENT_KINDS` entry) is a document, not a terminal (`-p` over stream-json). Output: one `ConversationEvent` JSON per
 * line on the session stream. Input: one `ConversationCommand` JSON per session input.
 */
/**
 * `ask` (shown as "Chat"): read-only, the agent reads, searches and answers, and a change it tries is refused (a
 * `refused` event). `plan` ("Plan first"): a plan to approve before anything changes. `acceptEdits` ("Allow
 * everything"): every tool runs without asking.
 */
export const CONVERSATION_MODES = ['ask', 'plan', 'acceptEdits'] as const;
export type ConversationMode = (typeof CONVERSATION_MODES)[number];

/** `at`: when the server wrote the line (epoch ms); absent on lines saved before stamps existed. */
export type ConversationEvent = ConversationEventBody & { at?: number };

type ConversationEventBody =
  | { k: 'user'; text: string }
  | { k: 'text'; text: string }
  /** Streamed text (Cursor): appended to the text block in progress. */
  | { k: 'text_delta'; text: string }
  | { k: 'tool'; id: string; name: string; summary: string }
  | { k: 'tool_done'; id: string; ok: boolean; output?: string }
  | {
      k: 'ask';
      /** The CLI's request id. */
      id: string;
      ask: 'plan' | 'question' | 'permission';
      tool: string;
      summary: string;
      /** The command or path a permission is about. */
      detail: string | null;
      plan: string | null;
      questions: {
        question: string;
        multiSelect: boolean;
        /** `recommended`: the agent's suggested answer ("Accept all recommended" picks it). */
        options: { label: string; description: string | null; recommended?: boolean }[];
      }[];
      /** A permission can be remembered for this session. */
      canRemember: boolean;
      /** Plan only: the model the user may switch to on Approve (`execSwitch: 'ask'`). */
      exec?: { model: string; effort: string | null } | null;
    }
  | {
      k: 'ask_done';
      id: string;
      outcome:
        | 'approved'
        | 'revised'
        | 'rejected'
        | 'allowed'
        | 'denied'
        | 'answered'
        | 'cancelled'
        /** The user chose "Chat about this": the ask closed with their message, to be asked again later. */
        | 'discussed';
      /** A question's answers, by question text: the answered card shows them. */
      answers?: Record<string, string>;
    }
  /** `msg`: Claude's id of the turn's last assistant message, where an edit of the next prompt forks from. */
  | { k: 'turn'; outcome: 'done' | 'stopped' | 'failed'; message?: string; msg?: string }
  /**
   * Prompt versions (`promptBranches.ts`): the prompt at `turn` (1-based, on the path shown) runs as `version` of `of`.
   * `version === of` after an edit is a new version; a lower one is the user switching back to it.
   */
  | { k: 'branch'; turn: number; version: number; of: number }
  /** The agent's own thread id (what `--resume` takes), each time it changes. */
  | { k: 'thread'; kind: AgentKind; id: string }
  /**
   * The working copy as a workspace checkpoint (`refs/cockpit/<ws>/<n>`) and the commit checked out. Without `end`: taken
   * before the next prompt. With `end`: how the version shown was left when the user moved to another one.
   */
  | { k: 'checkpoint'; n: number; head: string | null; end?: boolean }
  | { k: 'mode'; mode: ConversationMode }
  /**
   * Chat mode (`ask`) refused a change the agent tried (an edit, a command that changes things). The composer offers
   * "Allow everything" from it, until the mode changes or the next prompt.
   */
  | { k: 'refused'; tool: string; summary: string }
  /**
   * The agent's task checklist, whole (each event replaces the last): Claude's TodoWrite, Codex's todo_list, or a
   * ` ```relay-tasks ` block (`relayTasks.ts`). An empty list clears it.
   */
  | {
      k: 'tasks';
      items: { text: string; status: 'pending' | 'in_progress' | 'done' }[];
      source: 'todo' | 'block';
    }
  /** The model the session runs on: the start model, a picker change, or the exec switch after plan approval. */
  | { k: 'model'; model: string; effort?: string }
  /** The chosen model was refused (not in the plan, unknown id): the session moved to `to` and retried the turn. */
  | { k: 'model_fallback'; engine: AgentKind; from: string; to: string; reason: string }
  | { k: 'notice'; level: 'info' | 'error'; text: string }
  /** The account answering hit its plan limit. `next`: who takes over (auto), null = nobody left / ask / off. */
  | {
      k: 'limit';
      from: SessionAgentRef;
      resetsAt?: number;
      next: SessionAgentRef | null;
      mode: AutoSwitch;
      message?: string;
    }
  /** The session moved to another account or agent; `brief`: what the new one was told about the work so far. */
  | {
      k: 'handoff';
      from: SessionAgentRef;
      to: SessionAgentRef;
      reason: 'limit' | 'manual';
      resetsAt?: number;
      brief?: string;
      /** The same conversation continues (transcript carried over), instead of a fresh one with the brief. */
      resumed: boolean;
    }
  /**
   * How full the agent's context window is, in tokens. `estimated`: the engine reports no tokens, so it is counted
   * from the conversation's text.
   */
  | { k: 'context'; used: number; window: number; estimated: boolean };

/** An agent and account as a session names them. */
export interface SessionAgentRef {
  kind: AgentKind;
  /** Account id; unset = the CLI's own login. */
  id?: string;
  label: string;
}

/** One rung of a session's ladder: an agent, and the account to run it as. */
export const SessionLadderStepSchema = z.object({
  kind: AgentKindSchema,
  account: AccountRunSchema.optional(),
  label: z.string().max(80),
});
export type SessionLadderStep = z.infer<typeof SessionLadderStepSchema>;

/**
 * Which account a session runs as, and who takes over when it hits its limit: the same agent's other accounts first,
 * then the next agents in the chain. Set by the server (it owns the accounts); the host follows it on its own.
 */
export const SessionAccountPlanSchema = z.object({
  current: SessionLadderStepSchema,
  ladder: z.array(SessionLadderStepSchema).max(40),
  autoSwitch: AutoSwitchSchema,
});
export type SessionAccountPlan = z.infer<typeof SessionAccountPlanSchema>;

/** The workspace checkpoint taken before a prompt: recorded with it, so an edit can bring those files back. */
export const PromptCheckpointSchema = z.object({
  n: z.number().int().positive(),
  head: z
    .string()
    .regex(/^[0-9a-f]{40,64}$/)
    .nullable(),
});

export const ConversationCommandSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('prompt'),
    text: z.string().min(1),
    checkpoint: PromptCheckpointSchema.optional(),
  }),
  z.object({
    type: z.literal('answer'),
    id: z.string().min(1).max(100),
    allow: z.boolean(),
    /** With `allow: false`: tells the agent why, or what to change in a plan. */
    message: z.string().max(20_000).optional(),
    /** With `allow: false`: "Chat about this". `message` is the user's text; the agent talks it over, then asks again. */
    discuss: z.boolean().optional(),
    /** With `allow: false`: close a Relay question card without telling the agent ("Dismiss"). */
    dismiss: z.boolean().optional(),
    /** With `allow: true`: also allow this for the rest of the session. */
    remember: z.boolean().optional(),
    /** Approving a plan: true = run it on the execution model, false = keep the planning model. */
    execModel: z.boolean().optional(),
    /** The chosen labels of a question, by question text. */
    answers: z.record(z.string(), z.string()).optional(),
  }),
  z.object({ type: z.literal('interrupt') }),
  z.object({ type: z.literal('mode'), mode: z.enum(CONVERSATION_MODES) }),
  z.object({ type: z.literal('model'), model: z.enum(['default', 'opus', 'sonnet', 'haiku']) }),
]);
export type ConversationCommand = z.infer<typeof ConversationCommandSchema>;

/**
 * What happens to the working copy when the conversation goes back to an earlier point: nothing, the files as they
 * were (commits stay), or the branch too (`git reset --hard` to the commit checked out then, and those files).
 */
export const BranchFilesSchema = z.enum(['keep', 'restore', 'reset']);
export type BranchFiles = z.infer<typeof BranchFilesSchema>;

/**
 * A prompt version change on the host. `edit`: the prompt at `turn` gets a new version (its prompt follows as a normal
 * message). `switch`: show and continue `version` of it. `files`: only the working copy, to how the version now shown
 * left it (the first message after a switch).
 */
export const SessionBranchRequestSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('edit'),
    turn: z.number().int().positive(),
    files: BranchFilesSchema.default('keep'),
  }),
  z.object({
    op: z.literal('switch'),
    turn: z.number().int().positive(),
    version: z.number().int().positive(),
  }),
  z.object({ op: z.literal('files'), files: BranchFilesSchema }),
]);
export type SessionBranchRequest = z.infer<typeof SessionBranchRequestSchema>;

/** `turn`: before an edit of that prompt. Unset: before the first message after a switch. */
export const SessionBranchCheckSchema = z.object({ turn: z.number().int().positive().optional() });
export type SessionBranchCheck = z.infer<typeof SessionBranchCheckSchema>;

/** How the working copy compares with the point the conversation goes back to: what the files dialog offers. */
export interface BranchFilesCheck {
  /** A snapshot of that point exists (a workspace session, taken by this Relay, not yet pruned). */
  available: boolean;
  /** The files differ from the snapshot. */
  dirty: boolean;
  /** Commits on the branch now that were made after that point (a reset drops them). */
  dropped: number;
  /** Commits of that point the branch no longer has (a reset brings them back). */
  restored: number;
  /** Some of `dropped` are pushed already: after a reset the next push needs force. */
  pushed: boolean;
  /** The branch may move there: a named branch, not the default one, and that commit still exists. */
  canReset: boolean;
  branch: string | null;
}

/** An agent's task checklist in short: what a session row and the chat header count. */
export const SessionTasksSchema = z.object({
  done: z.number().int().nonnegative(),
  total: z.number().int().positive(),
  /** The item in progress (or the next pending one). */
  current: z.string().max(200).nullable(),
});
export type SessionTasks = z.infer<typeof SessionTasksSchema>;

export const CockpitSessionSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{8,64}$/),
  workspaceId: WorkspaceIdSchema,
  kind: SessionKindSchema,
  title: z.string(),
  state: z.enum(SESSION_STATES),
  /** Agent waits for input / finished its turn (output idle + prompt marker). */
  waiting: z.boolean(),
  /**
   * Why a conversation is `waiting`: true = it asked you something (a question, a permission, a plan to approve);
   * false = its turn simply ended. Unset (a terminal agent, an older host) reads as asking.
   */
  asking: z.boolean().optional(),
  /** A finished turn you have looked at (the session was open in the Cockpit). Cleared when the next turn starts. */
  seen: z.boolean().optional(),
  /** An agent session's name: `draft` = the start of its first message while AI names it, `auto` = named by AI from its first message, `user` = renamed by hand. Chats keep theirs in `chat`. */
  titleSource: z.enum(['draft', 'auto', 'user']).optional(),
  exitCode: z.number().int().nullable(),
  startedAt: EpochMsSchema,
  lastOutputAt: EpochMsSchema.nullable(),
  cols: z.number().int(),
  rows: z.number().int(),
  /** The board card this session works on (started from a card). */
  cardId: z.string().max(64).optional(),
  /** A chat: not tied to a workspace (`workspaceId` is `CHAT_WORKSPACE_ID`), run in this folder. */
  chat: ChatMetaSchema.optional(),
  /** An agent that still plans: its plan is not approved yet, so it has not changed files. */
  planning: z.boolean().optional(),
  /** Agent sessions: the latest task checklist, until a new one replaces it. */
  tasks: SessionTasksSchema.optional(),
  /** Chats: PR/MR links, unshipped git state, dismiss timestamp. */
  ship: ChatShipSchema.optional(),
  /** Agent sessions: how full the context window was after the last turn (`estimated`: counted from the text). */
  context: z
    .object({
      used: z.number().int().nonnegative(),
      window: z.number().int().positive(),
      estimated: z.boolean(),
    })
    .optional(),
  /** The work moved on to this session (an approved plan runs there, or a full context continues there). */
  continuedIn: z.object({ id: z.string().max(64), title: z.string().max(300) }).optional(),
  /** The session this one continues. */
  continuedFrom: z.object({ id: z.string().max(64), title: z.string().max(300) }).optional(),
  /** The user went back from this session to `continuedIn`, the one it had continued: kept to read. */
  wentBack: z.boolean().optional(),
  /** The work came back here from that session ("Go back"): this one takes messages again. */
  cameBackFrom: z.object({ id: z.string().max(64), title: z.string().max(300) }).optional(),
  /**
   * Its process is gone (host restart) but its chat is kept: the next message starts the agent again and resumes the
   * same conversation. Kept until the user ends the session.
   */
  restorable: z.boolean().optional(),
  /** `web`: the dev server's address once its output named it. `frameBlocked` = its headers refuse an iframe. */
  preview: z.object({ url: z.string(), frameBlocked: z.boolean() }).optional(),
  /** Agent sessions: the account (pass) it runs as. */
  account: z.object({ id: z.string().max(64), label: z.string().max(80) }).optional(),
  /** Limits this session ran into, newest last (the server marks those accounts as resting). */
  limits: z
    .array(
      z.object({
        id: z.string().max(64),
        resetsAt: EpochMsSchema.optional(),
        at: EpochMsSchema,
      }),
    )
    .max(20)
    .optional(),
});
export type CockpitSession = z.infer<typeof CockpitSessionSchema>;

/** The MR (and review thread) an agent session was started from: MR Detail and the Cockpit link to each other. */
export const SessionMrLinkSchema = z.object({
  repoId: z.string().min(1).max(64),
  iid: z.number().int().positive(),
  /** The reviewer thread last handed to this session. */
  discussionId: z.string().max(64).optional(),
  title: z.string().max(300).optional(),
  /**
   * A restack session: the branch's tip on GitLab when the restack started. The push button force pushes with this
   * lease, so a push someone made meanwhile is refused instead of overwritten.
   */
  restackLease: z
    .object({
      branch: z.string().min(1).max(255),
      tip: z.string().regex(/^[0-9a-f]{7,64}$/),
    })
    .optional(),
});
export type SessionMrLink = z.infer<typeof SessionMrLinkSchema>;

/**
 * An AI device-test session: Claude with only the bench and Marionette MCP tools, no file edits
 * and no shell. The bench tools reach the dashboard on `benchUrl` with a token scoped to this one run.
 */
export const TEST_RUN_ENGINES = AGENT_KINDS;
export const TestRunEngineSchema = z.enum(TEST_RUN_ENGINES);
export type TestRunEngine = z.infer<typeof TestRunEngineSchema>;
/** Cursor models an AI device test may use: Auto (balanced) and Composer 2.5 Fast, nothing else. */
export const CURSOR_TEST_MODELS = ['auto', 'composer-2.5-fast'] as const;
export const CursorTestModelSchema = z.enum(CURSOR_TEST_MODELS);
export type CursorTestModel = z.infer<typeof CursorTestModelSchema>;

export const TestRunProfileSchema = z
  .object({
    benchUrl: z.string().regex(/^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/),
    token: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/),
    runId: z.string().uuid(),
    engine: TestRunEngineSchema.default('claude'),
    /** `cursor` only. */
    cursorModel: CursorTestModelSchema.default('auto'),
    /**
     * A web app instead of a phone: the dev server's address on the Mac. The tester gets a browser (Playwright MCP)
     * that may only navigate on this origin.
     */
    web: z
      .object({ url: z.string().regex(/^https?:\/\/localhost:\d{2,5}\/[^\s]*$/) })
      .strict()
      .optional(),
  })
  .strict();
export type TestRunProfile = z.infer<typeof TestRunProfileSchema>;

/** `flutter run` build mode. Debug has no flag, so hot reload stays available. */
export const FLUTTER_RUN_MODES = ['debug', 'profile', 'release'] as const;
export const FlutterRunModeSchema = z.enum(FLUTTER_RUN_MODES);
export type FlutterRunMode = z.infer<typeof FlutterRunModeSchema>;

/** A `package.json` script name: what `web` runs as `<pm> run <script>`. Nothing else reaches the command line. */
export const WEB_SCRIPT_RE = /^[A-Za-z0-9:._-]{1,64}$/;
export const WebScriptSchema = z.string().regex(WEB_SCRIPT_RE);
export const WEB_PACKAGE_MANAGERS = ['pnpm', 'npm', 'yarn', 'bun'] as const;
export type WebPackageManager = (typeof WEB_PACKAGE_MANAGERS)[number];
export const WEB_FRAMEWORKS = ['nuxt', 'next', 'astro', 'vite', 'react-scripts', 'other'] as const;
export type WebFramework = (typeof WEB_FRAMEWORKS)[number];

/** What a web workspace can run: its package manager (from the lockfile) and its `package.json` scripts. */
export const WebRunTargetsSchema = z
  .object({
    pm: z.enum(WEB_PACKAGE_MANAGERS),
    framework: z.enum(WEB_FRAMEWORKS),
    scripts: z.array(WebScriptSchema),
    /** `dev`, else `start`, `serve`, `preview`; null when none of them exists. */
    defaultScript: WebScriptSchema.nullable(),
  })
  .strict();
export type WebRunTargets = z.infer<typeof WebRunTargetsSchema>;

/**
 * Entrypoints a workspace can run. `plainMain` is only true when no flavored file exists. `kind`: `pubspec.yaml` =
 * flutter, else `package.json` = web (with `web`). An older host agent sends no `kind`: read it as flutter.
 */
export const RunTargetsSchema = z
  .object({
    flavors: z.array(FlavorSchema),
    plainMain: z.boolean(),
    kind: z.enum(['flutter', 'web', 'unknown']).optional(),
    web: WebRunTargetsSchema.optional(),
  })
  .strict();
export type RunTargets = z.infer<typeof RunTargetsSchema>;

const AgentModelIdSchema = z.string().regex(/^[a-z0-9.-]{1,64}$/i);

export const SessionStartSchema = z
  .object({
    workspaceId: WorkspaceIdSchema,
    kind: SessionKindSchema,
    /** `flutter`: the device id for `flutter run -d`. */
    deviceId: z
      .string()
      .regex(/^[A-Za-z0-9._:-]{1,120}$/)
      .optional(),
    /**
     * `flutter`: name of `lib/main_<flavor>.dart`. Omitted when the workspace has one flavored
     * entrypoint, or only `lib/main.dart`.
     */
    flavor: FlavorSchema.optional(),
    /** `flutter`: debug (the default) passes no mode flag. */
    mode: FlutterRunModeSchema.default('debug'),
    /** `flutter`: an iOS device keeps `-t` and drops `--flavor`. */
    ios: z.boolean().default(false),
    /** `web`: the `package.json` script to run. Omitted = the workspace's default (`dev`, `start`, …). */
    script: WebScriptSchema.optional(),
    cols: z.number().int().min(20).max(500).default(100),
    rows: z.number().int().min(5).max(200).default(30),
    /** `claude` / `cursor`: model the session starts on (planning). Unset = the built-in default. */
    model: AgentModelIdSchema.optional(),
    /** `claude`: model (and effort) the session switches to when the user approves a plan. */
    execModel: AgentModelIdSchema.optional(),
    execEffort: AgentEffortSchema.optional(),
    execSwitch: z.enum(['ask', 'auto']).optional(),
    /** `claude`: `allow` allows permission asks while planning too. */
    planPermissions: z.enum(['ask', 'allow']).optional(),
    /** Agent sessions: the account (pass) to run as. Unset = whichever holds the baton. */
    accountId: z.string().max(64).optional(),
    /**
     * `claude`: the Figma bridge tools. Omitted = read-only tools; `false` = none; `{ write: true }` also offers the
     * tools that edit the Figma file (each call still asks the user).
     */
    figma: z
      .union([z.literal(false), z.object({ write: z.boolean().default(false) }).strict()])
      .optional(),
    /** `claude`: the voice assistant's chat gets Relay's own tools (`relayTools.ts`). */
    relay: z.boolean().optional(),
  })
  .strict();
export type SessionStart = z.infer<typeof SessionStartSchema>;
/** What a caller may omit; `SessionStartSchema.parse` fills `mode`, `ios`, `cols`, and `rows`. */
export type SessionStartInput = z.input<typeof SessionStartSchema>;

export const SessionInputSchema = z
  .object({
    data: z
      .string()
      .min(1)
      .max(64 * 1024),
  })
  .strict();
export const SessionResizeSchema = z
  .object({ cols: z.number().int().min(20).max(500), rows: z.number().int().min(5).max(200) })
  .strict();

export const FlutterDeviceSchema = z.object({
  id: z.string(),
  name: z.string(),
  platform: z.string(),
  emulator: z.boolean(),
  /** `device` = connected/running; `emulator` = an AVD/simulator that can be booted. */
  source: z.enum(['device', 'emulator']),
});
export type FlutterDevice = z.infer<typeof FlutterDeviceSchema>;

/** What "Start with agent" will hand the agent from the Notion card (dialog preview). */
export interface CardContentPreview {
  /** The first part of the card body as markdown. */
  excerpt: string;
  chars: number;
  truncated: boolean;
  imageCount: number;
  fileCount: number;
  parent: { title: string; chars: number } | null;
  parentError: string | null;
  links: string[];
}

/** One file the user attaches on Start with agent. */
export interface CardStartAttachment {
  name: string;
  dataBase64: string;
}

/** One uploaded file (base64, 5 MB once decoded): Start, chat, Propose changes, plan answers. */
export const UploadAttachmentSchema = z
  .object({
    name: z.string().min(1).max(255),
    dataBase64: z.string().min(1).max(7_000_000),
  })
  .strict();

/** `POST /api/cockpit/workspaces/:id/attachments` and `POST /api/deck/:id/attachments`. */
export const SaveAttachmentsBodySchema = z
  .object({ attachments: z.array(UploadAttachmentSchema).min(1).max(10) })
  .strict();
export type SaveAttachmentsBody = z.infer<typeof SaveAttachmentsBodySchema>;
export interface SaveAttachmentsResult {
  /** Absolute paths on the host, in the order sent. */
  paths: string[];
}

/** The message plus where the files are, so the agent opens them (Claude and Cursor both read paths). */
export function withAttachmentPaths(text: string, paths: readonly string[]): string {
  if (paths.length === 0) return text;
  return `${text}

Attachments saved on this machine. Open every one before you answer (images included). \`@<file name>\` in my message means the attached file of that name (spaces and symbols in the name may be written as \`-\`):
${paths.map((p) => `- ${p}`).join('\n')}`;
}

const ATTACHMENT_NOTE = '\n\nAttachments saved on this machine.';

/** `withAttachmentPaths` undone: what the user wrote, and the files that went with it (for the chat to show them). */
export function splitAttachmentPaths(text: string): { text: string; paths: string[] } {
  const at = text.lastIndexOf(ATTACHMENT_NOTE);
  if (at < 0) return { text, paths: [] };
  const paths = text
    .slice(at + ATTACHMENT_NOTE.length)
    .split('\n')
    .filter((l) => l.startsWith('- '))
    .map((l) => l.slice(2).trim())
    .filter(Boolean);
  return paths.length > 0 ? { text: text.slice(0, at), paths } : { text, paths: [] };
}

/** A stacked card start waiting for its parent card's branch to be pushed (bulk start, "after another card"). */
export interface QueuedCardStart {
  id: string;
  cardId: string;
  cardTitle: string;
  parentCardId: string;
  parentTitle: string;
  /** The parent card's Branch formula: the base of this card's branch. */
  parentBranch: string | null;
  workspaceId: string;
  agent: AgentKind;
  status: 'queued' | 'starting' | 'started' | 'failed';
  error: string | null;
  errorCode: string | null;
  sessionId: string | null;
  startedWorkspaceId: string | null;
  createdAt: number;
}

/**
 * A card started before a session that was still planning (Start card, "Before a session"). The session waits for the
 * new card's branch to be pushed, is then rebased onto it, and only then may its plan be approved.
 */
export interface SessionStackLink {
  id: string;
  /** The session that now comes after the new card. */
  childSessionId: string;
  childCardId: string;
  childTitle: string;
  childWorkspaceId: string;
  parentCardId: string;
  parentTitle: string;
  parentBranch: string;
  /** `waiting` for the parent's push, `rebased` onto it, or `failed` (rebase conflict, git error). */
  state: 'waiting' | 'rebased' | 'failed';
  error: string | null;
  createdAt: number;
}

/** The steps of a card start, reported live as `card.start.progress` events so the dialog can show them. */
export const CARD_START_STAGES = [
  'checking',
  'worktree',
  'branch',
  'card',
  'assets',
  'brief',
  'agent',
  'prompt',
  'status',
  'done',
] as const;
export const CardStartStageSchema = z.enum(CARD_START_STAGES);
export type CardStartStage = z.infer<typeof CardStartStageSchema>;

/** Moving the card to In Progress, done by the server once the agent session started. Never fails the start. */
export interface CardStartStatus {
  outcome: 'updated' | 'unchanged' | 'failed';
  /** The status Notion has now, or null when the write failed before a read. */
  status: string | null;
  error: string | null;
}
