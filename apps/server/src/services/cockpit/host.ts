import type {
  AccountOp,
  AccountRun,
  AgentReachInstallResult,
  BranchFilesCheck,
  SessionBranchCheck,
  SessionBranchRequest,
  AgentReachStatus,
  ChatFsOp,
  ChatStorageOp,
  ChatMeta,
  SessionAccountPlan,
  SessionLadderStep,
  PickOp,
  PickOpResult,
  AgentEffort,
  CliKind,
  ClaudeBackendProfile,
  HermesOp,
  FetchFailure,
  FigmaToolsProfile,
  MeetingsToolsProfile,
  NotionToolsProfile,
  BenchToolsProfile,
  NotionEnv,
  FolderPickResult,
  LocalBranchList,
  TestRunProfile,
} from '@relay/shared';
import type { CommitResult, SquashOptions, SquashResult, WsCommit } from './branchOps';
import type {
  CockpitSession,
  DiffFile,
  FlutterDevice,
  FlutterRunMode,
  RunTargets,
  SessionKind,
} from '@relay/shared';
import type { HostAgentModels } from './agentAccount';
import type { HostAgentUsage, LocalDirListing, WsRunResult } from '@relay/shared';
import type { RebaseResult } from './rebaseOps';
import type { RestackRequest, RestackResult } from './restackOps';
import type { RestackManualOp, RestackManualState } from './restackManualOps';
import type { SessionEvent } from './sessions';
import type { ExistingBranch, IntegrityStep } from './workflowOps';
import type {
  CleanupApplyResult,
  TmpCleanupFacts,
  WsCleanupFacts,
  WsCleanupItem,
} from './wsCleanup';
import type { DiffMode, WsStatus } from './workspaceFs';

/**
 * The Mac side of the Mobile Dev Cockpit. ONE interface, two implementations:
 *  - `LocalCockpitHost`: runs on this machine (dashboard not in Docker), and inside the host agent (`pnpm agent`).
 *  - `RemoteCockpitHost`: the dashboard in Docker reaches the agent's `/v1/cockpit/*` routes.
 * Grows per phase: AI, workspaces + local diffs, PTY sessions.
 */

export interface AiRunRequest {
  prompt: string;
  /** Full model id, e.g. `claude-opus-5-5` or `composer-2.5-fast`. */
  model: string;
  timeoutMs: number;
  /** Which CLI answers; default `claude`. */
  engine?: CliKind | undefined;
  /** Thinking effort (`ENGINE_CAPS[engine].effort`): `low` for the fast tier, or the one chosen in Settings. */
  effort?: AgentEffort | undefined;
  /** The account (login home or key) the CLI runs as; unset = the CLI's own login. */
  account?: AccountRun | undefined;
  /** Images that go with the prompt (Claude and Codex; other CLIs refuse a request with images). */
  images?: AiImage[] | undefined;
}

export const AI_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
/** An image for the model, base64 without a data: prefix. */
export interface AiImage {
  mediaType: (typeof AI_IMAGE_TYPES)[number];
  dataBase64: string;
}

export interface CockpitHostHealth {
  /** `claude` CLI found and runnable. */
  claude: { available: boolean; reason: string | null };
  /** `cursor-agent` CLI found and runnable. Absent on a host agent older than the Cursor fallback. */
  cursor?: { available: boolean; reason: string | null };
  /** `agy` CLI found, runnable and logged in. Absent on a host agent older than the Antigravity engine. */
  antigravity?: { available: boolean; reason: string | null };
  /** `codex` CLI found, runnable and logged in. Absent on a host agent older than the Codex engine. */
  codex?: { available: boolean; reason: string | null };
  /** `hermes` CLI found, with a provider login or key and a default model. Absent on an older host agent. */
  hermes?: { available: boolean; reason: string | null };
}

/** One agent's availability in a health report; a host agent too old to report it counts as unavailable. */
export function agentHealth(
  h: CockpitHostHealth,
  kind: CliKind,
): { available: boolean; reason: string | null } {
  return (
    h[kind] ?? {
      available: false,
      reason: 'The host agent is too old to report this CLI; restart `pnpm agent`.',
    }
  );
}

/** `wsCheckoutBranch`: `fetchFailed` set = origin unreachable, the local copy was used. Absent from older agents. */
export interface CheckoutBranchResult {
  branch: string;
  synced: boolean;
  fetchFailed?: FetchFailure | null;
}

export class CockpitHostError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 502,
    /** Secret-free extra data, e.g. the flavors a run must choose from. */
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'CockpitHostError';
  }
}

export type { HermesOp } from '@relay/shared';

/** Options for `sessionStart`. Flutter fields are ignored for every other kind. */
export interface SessionStartOpts {
  kind: SessionKind;
  deviceId?: string | undefined;
  cols: number;
  rows: number;
  testRun?: TestRunProfile | undefined;
  /** `claude`: the Figma bridge tools (Relay's loopback address and this session's token). */
  figma?: FigmaToolsProfile | undefined;
  /** Conversation kinds: Relay's meetings tools (loopback address and this session's token). */
  meetings?: MeetingsToolsProfile | undefined;
  /** Conversation kinds: the read-only notion tools (loopback address and this session's token). */
  notion?: NotionToolsProfile | undefined;
  /** Conversation kinds: the read-only Test Bench tools (loopback address and this session's token). */
  bench?: BenchToolsProfile | undefined;
  /** Conversation kinds: the Notion connection of Settings in the session's env, for `nts`. Never written to disk. */
  notionEnv?: NotionEnv | undefined;
  /** `flutter`: `lib/main_<flavor>.dart`. Omitted lets the host pick the only entrypoint. */
  flavor?: string | undefined;
  mode?: FlutterRunMode | undefined;
  /** `flutter`: iOS keeps `-t` and drops `--flavor`. */
  ios?: boolean | undefined;
  /** `web`: the `package.json` script. Omitted = the workspace's default. */
  script?: string | undefined;
  /** `claude` / `cursor`: model the session starts on. Unset = the built-in default. */
  model?: string | undefined;
  /** `claude`: model + effort the session switches to once the user approves a plan. */
  execModel?: string | undefined;
  execEffort?: AgentEffort | undefined;
  execSwitch?: 'ask' | 'auto' | undefined;
  /** `claude`: `allow` allows permission asks while planning too. */
  planPermissions?: 'ask' | 'allow' | undefined;
  /** Shown in the session list: the card title for a card's agent. */
  title?: string | undefined;
  /** The board card the session works on. */
  cardId?: string | undefined;
  /** `claude`: run Claude Code on this provider (GLM, DeepSeek, a custom API) instead of the Anthropic login. */
  claudeBackend?: ClaudeBackendProfile | undefined;
  /** Agent sessions: the account it runs as and who takes over at a limit; unset = the CLI's own login. */
  accounts?: SessionAccountPlan | undefined;
  /** A chat: `ref.path` is any folder inside the chat roots (not a workspace); `dir` is filled in by the host. */
  chat?: Omit<ChatMeta, 'dir'> | undefined;
}

/** Rename a session; move or pin a chat; mark a finished turn seen. */
export interface SessionUpdate {
  title?: string | undefined;
  /** The user has looked at the finished turn. Ignored unless the turn simply ended (not a question). */
  seen?: true | undefined;
  /** An agent session (not a chat): how its title came about. Chats keep theirs in `chat`. */
  titleSource?: ChatMeta['titleSource'];
  /** `projectId: null` takes a chat out of its project. */
  chat?:
    | {
        projectId?: string | null | undefined;
        pinned?: boolean | undefined;
        titleSource?: ChatMeta['titleSource'];
      }
    | undefined;
  /** Chats: dismiss ship warnings until the next edit or PR. */
  ship?: { doneAt: number } | undefined;
}

/** A session moving to another account or agent (`sessionSwitch`). */
export interface SessionSwitchRequest {
  to: SessionLadderStep;
  /** The ladder from the new position on (the server re-reads which accounts rest). */
  plan: SessionAccountPlan;
  /** `after_turn` waits for the running turn; `now` stops it. */
  when: 'now' | 'after_turn';
}

/** Every workspace call names the directory (the host re-validates it against its roots) and the workspace id. */
export interface WsRef {
  path: string;
  wsId: string;
}

export interface WsValidation {
  realPath: string;
  branch: string | null;
  origin: string | null;
}

export interface CockpitHost {
  /** `refresh` drops the cached CLI checks (the binary may have been installed or fixed since). */
  health(refresh?: boolean): Promise<CockpitHostHealth>;
  /** `claude -p` or `cursor-agent -p` headless; resolves with the model's final text (not parsed). */
  ai(req: AiRunRequest): Promise<{ text: string }>;
  /** The models the local logins may use and their subscriptions. Optional: an older host agent lacks it. */
  agentModels?(refresh?: boolean): Promise<HostAgentModels>;
  /** How much of each agent login's plan limit is left. Optional: an older host agent lacks it. */
  agentUsage?(refresh?: boolean): Promise<HostAgentUsage>;
  /** Hermes logins and keys on the Mac (`hermes auth`). Optional: an older host agent lacks it. */
  hermes?(op: HermesOp): Promise<unknown>;
  /** Agent accounts' login homes: identity, usage, login. Optional: an older host agent lacks it. */
  accounts?(op: AccountOp): Promise<unknown>;

  // ── workspaces
  /** Opens the computer's folder dialog. Optional: an older host agent lacks it (the form then takes a typed path). */
  pickFolder?(): Promise<FolderPickResult>;
  wsValidate(ref: WsRef): Promise<WsValidation>;
  /**
   * One folder on the host for `@` mentions (inside or leading to the roots). `roots` are the mention folders as
   * typed (`mentionRoots.ts`); unset = the workspace roots. Optional: older host agents lack it.
   */
  fsList?(dir: string, roots?: readonly string[]): Promise<LocalDirListing>;
  /** A text file inside the roots, cut at 64 KB, for `@` mentions in Ask AI. Optional like `fsList`. */
  fsReadText?(
    path: string,
    roots?: readonly string[],
  ): Promise<{ path: string; content: string; truncated: boolean }>;
  /** Writes the standing agent rules into the workspace, excluded from git (`agentRules.ts`). */
  wsEnsureAgentRules(ref: WsRef): Promise<void>;
  wsStatus(ref: WsRef): Promise<WsStatus>;
  /** A shell command the user runs by hand (Cockpit run bar). Optional: an older host agent lacks it. */
  wsRun?(ref: WsRef, command: string): Promise<WsRunResult>;
  /** Local heads and origin/* refs as of the last fetch (Branches page). */
  wsListBranches(ref: WsRef): Promise<LocalBranchList>;
  /** Deletes a local branch (not the checked-out one, not one another worktree holds). */
  wsDeleteBranch(ref: WsRef, branch: string, force: boolean): Promise<{ sha: string }>;
  /** `git fetch origin`, reporting why it failed (VPN off, credentials). null = fetched. */
  wsFetch(ref: WsRef): Promise<FetchFailure | null>;
  wsDiff(ref: WsRef, mode: DiffMode, base?: string): Promise<{ files: DiffFile[]; label: string }>;
  wsTree(ref: WsRef): Promise<{ paths: string[]; truncated: boolean }>;
  wsReadFile(ref: WsRef, rel: string): Promise<{ content: string; hash: string; size: number }>;
  wsWriteFile(
    ref: WsRef,
    rel: string,
    content: string,
    expectedHash: string | null,
  ): Promise<{ hash: string }>;
  /** Snapshot before an agent turn: the checkpoint number, and the commit checked out (older host agents omit it). */
  wsCheckpoint(ref: WsRef): Promise<{ n: number; head?: string | null }>;

  // ── sessions
  sessionStart(ref: WsRef, opts: SessionStartOpts): Promise<CockpitSession>;
  sessions(): Promise<CockpitSession[]>;
  sessionInput(id: string, data: string): Promise<void>;
  sessionResize(id: string, cols: number, rows: number): Promise<void>;
  sessionKill(id: string): Promise<void>;
  /** Stops a chat's process but keeps the chat (resumes on the next message). Optional: older host agents lack it. */
  sessionPause?(id: string): Promise<void>;
  /** Renames a session, or moves / pins a chat. Optional: older host agents lack it. */
  sessionUpdate?(id: string, patch: SessionUpdate): Promise<CockpitSession>;
  /**
   * Turns a kept session's Figma edit tools on or off; a running agent stops and resumes on the next message. Optional:
   * older host agents lack it.
   */
  sessionSetFigmaWrite?(id: string, write: boolean): Promise<CockpitSession>;
  /** Agent Reach on the host (`agentReach.ts`). Optional: older host agents lack it. */
  agentReachStatus?(refresh?: boolean): Promise<AgentReachStatus>;
  /** Installs or updates Agent Reach on the host; only on the user's click. */
  agentReachInstall?(): Promise<AgentReachInstallResult>;
  /** Chat folders on the host (`chatFs.ts`). Optional: older host agents lack it. */
  chatFs?(op: ChatFsOp): Promise<unknown>;
  /** Chat storage: sizes, breakdown, Slim, Delete, leftover transcripts (`chatStorage/`). Optional: older host agents lack it. */
  chatStorage?(op: ChatStorageOp): Promise<unknown>;
  /** Moves an agent session to another account or agent. Optional: an older host agent lacks it. */
  sessionSwitch?(id: string, req: SessionSwitchRequest): Promise<CockpitSession>;
  /** Edits a prompt or switches its version (`promptBranches.ts`). Optional: an older host agent lacks it. */
  sessionBranch?(id: string, req: SessionBranchRequest): Promise<CockpitSession>;
  /** How the working copy compares with the point a prompt edit goes back to. Optional, as `sessionBranch`. */
  sessionBranchCheck?(id: string, req: SessionBranchCheck): Promise<BranchFilesCheck>;
  /** Replays from `since`, then streams; resolves when the stream ends (exit, abort, agent gone). */
  sessionAttach(
    id: string,
    since: number,
    onEvent: (e: SessionEvent) => void,
    signal: AbortSignal,
  ): Promise<void>;
  flutterDevices(ref: WsRef): Promise<FlutterDevice[]>;
  /** `lib/main_*.dart` in the workspace, plus whether a plain `lib/main.dart` is the only target. */
  flutterRunTargets(ref: WsRef): Promise<RunTargets>;
  flutterLaunchEmulator(ref: WsRef, emulatorId: string): Promise<void>;

  // ── Test Bench: local history with trailers, and the one-commit squash before an MR.
  wsLog(ref: WsRef, base: string): Promise<WsCommit[]>;
  wsSquashForMr(
    ref: WsRef,
    branch: string,
    base: string,
    opts?: SquashOptions,
  ): Promise<SquashResult>;
  /** Promote: one fixed git step in a pick worktree (`pickOps.ts`). Optional: an older host agent lacks it. */
  wsPick?(ref: WsRef, op: PickOp): Promise<PickOpResult>;
  /** Rebases the checked-out branch onto `origin/<parent>` (`rebaseOps.ts`). Optional: an older host agent lacks it. */
  wsRebaseOnto?(ref: WsRef, parent: string): Promise<RebaseResult>;
  /** Moves stacked children onto their parent's new head (`restackOps.ts`). Optional: an older host agent lacks it. */
  wsRestackChildren?(ref: WsRef, req: RestackRequest): Promise<RestackResult>;
  /** A restack resolved by hand (`restackManualOps.ts`). Optional: an older host agent lacks it. */
  wsRestackManual?(ref: WsRef, op: RestackManualOp): Promise<RestackManualState>;

  // ── workflow
  wsIntegrity(ref: WsRef): Promise<{ ok: boolean; steps: IntegrityStep[] }>;
  wsStartBranch(
    ref: WsRef,
    branch: string,
    base: string,
    /** An existing branch: reset it to `base` or check it out as it is. Unset = refuse (`branch_exists`). */
    existing?: ExistingBranch,
  ): Promise<{ branch: string; base: string; replaced: boolean; reused?: boolean }>;
  /**
   * A new branch from `base` in its own git worktree next to the workspace (bulk start). The new path is inside the
   * allowed roots, or the worktree is removed again and the call fails. `existing` as in `wsStartBranch`.
   */
  wsAddWorktree(
    ref: WsRef,
    branch: string,
    base: string,
    existing?: ExistingBranch,
  ): Promise<{ path: string; replaced?: boolean; reused?: boolean }>;
  /** Removes a worktree `wsAddWorktree` made for `ref`. Its branch stays. */
  wsRemoveWorktree(ref: WsRef, path: string): Promise<void>;
  /** Stashes (untracked included) or discards the working tree's changes; `stash` = the new stash commit. */
  wsCleanTree(
    ref: WsRef,
    mode: 'stash' | 'discard',
  ): Promise<{ mode: 'stash' | 'discard'; stash: string | null }>;
  /** Commits all working-tree changes as a new commit, or amends them into the branch's last commit. */
  wsCommit(
    ref: WsRef,
    opts: { message?: string | undefined; amend: boolean; base: string },
  ): Promise<CommitResult>;
  /** Puts an existing branch (an MR's source) in the working tree; `synced` = it matches or contains origin's tip. */
  wsCheckoutBranch(ref: WsRef, branch: string): Promise<CheckoutBranchResult>;
  /** Stores a file for an agent inside `.git/` (never committed); returns its absolute path on the Mac. */
  wsSaveAttachment(
    ref: WsRef,
    group: string,
    name: string,
    dataBase64: string,
  ): Promise<{ path: string }>;
  /** An image saved by `wsSaveAttachment`, read back for the chat. Optional: an older host agent lacks it. */
  wsReadAttachment?(ref: WsRef, path: string): Promise<{ dataBase64: string; mime: string }>;
  /** Storage cleanup: what the cockpit left in this workspace's git dir (attachments, refs, branches). */
  wsCleanupFacts(ref: WsRef, base: string): Promise<WsCleanupFacts>;
  /** Deletes the given items, each re-checked at that moment (see `wsCleanup.ts`). */
  wsCleanupApply(
    ref: WsRef,
    base: string,
    items: readonly WsCleanupItem[],
  ): Promise<CleanupApplyResult>;
  /** Cockpit leftovers in the host's OS temp dir. */
  tmpCleanupFacts(): Promise<TmpCleanupFacts>;
  /** An AI web test: the newest screenshot its browser saved after `since` (epoch ms on the host), or null. */
  benchWebShot(runId: string, since: number): Promise<Buffer | null>;
  tmpCleanupApply(names: readonly string[]): Promise<CleanupApplyResult>;
}
