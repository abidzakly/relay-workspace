import { execFile, execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  relayActionsInstruction,
  relayCalloutsInstruction,
  FLAVOR_RE,
  type ChatMeta,
  type CockpitSession,
  type CursorTestModel,
  type AgentEffort,
  type FlutterDevice,
  type FlutterRunMode,
  FIGMA_MCP_NAME,
  FIGMA_READ_TOOLS,
  FIGMA_WRITE_TOOLS,
  OTHER_FIGMA_MCP_SERVERS,
  OTHER_FIGMA_PLUGINS,
  type FigmaToolsProfile,
  MEETINGS_MCP_NAME,
  MEETINGS_READ_TOOLS,
  NOTION_MCP_NAME,
  NOTION_READ_TOOLS,
  MEETINGS_WRITE_TOOLS,
  RELAY_MCP_NAME,
  RELAY_TOOLS,
  type MeetingsToolsProfile,
  type NotionToolsProfile,
  BENCH_MCP_NAME,
  BENCH_READ_TOOLS,
  type BenchToolsProfile,
  type NotionEnv,
  notionEnvVars,
  type RunTargets,
  type SessionKind,
  type TestRunProfile,
  type ConversationMode,
  ConversationCommandSchema,
  type ConversationCommand,
  type ConversationEvent,
  type ClaudeBackendProfile,
  isConversationKind,
  ENGINE_CAPS,
  type SessionAccountPlan,
  type SessionAgentRef,
  type SessionLadderStep,
  summarizeTasks,
  activePath,
  type BranchFilesCheck,
  type BranchTree,
  buildBranches,
  contextBefore,
  pathThread,
  type SessionBranchCheck,
  type SessionBranchRequest,
  type TurnCheckpoint,
  turnAt,
} from '@relay/shared';
import type { Logger } from '../../util/logger';
import { listEntrypoints } from '../flutterBuild';
import { loadNodePty, type NodePtyModule, type NodePtyProcess } from '../ptyBackend';
import { agentReachCommand, agentReachPrompt } from './agentReach';
import { CLAUDE_BIN, CLAUDE_SESSION_MODEL } from './claudeCli';
import { ClaudeConversation, claudeCliMode } from './claudeConversation';
import { CursorConversation } from './cursorConversation';
import { eventLine } from './eventLine';
import {
  contextEvent,
  contextWindowFor,
  estimateContextTokens,
  parseEventLines,
} from './contextWindow';
import { ANTIGRAVITY_BIN, ANTIGRAVITY_MODEL } from './antigravityCli';
import { AntigravityConversation } from './antigravityConversation';
import { CODEX_BIN, CODEX_MODEL } from './codexCli';
import { CodexConversation } from './codexConversation';
import { CURSOR_BIN, CURSOR_MODEL } from './cursorCli';
import { CockpitHostError, type SessionSwitchRequest, type SessionUpdate } from './host';
import { accountEnv } from './accountHome';
import { classifyLimit, simulatedLimit } from '../ai/accounts/limitDetect';
import {
  carryTranscript,
  editBrief,
  handoffBrief,
  nextRung,
  planWithoutKeys,
  rungKey,
} from './sessionSwitch';
import { applyFiles, checkFiles, headOf } from './turnSnapshots';
import { checkpoint } from './workspaceFs';
import { ChatShipWatcher } from './chatShipWatch';
import type { PersistedSpec, SessionStore } from './sessionStore';
import { openAsks, staleReply, type AskEvent } from './staleAsks';
import { BLOCK_QUESTIONS_TOOL } from './blockQuestions';
import {
  PLAYWRIGHT_MCP_NAME,
  playwrightServer,
  WEB_TEST_DENIED_TOOLS,
  webRunDir,
} from './webTestBrowser';
import {
  ChainedPty,
  DevUrlWatcher,
  listeningUrl,
  probeFrameBlocked,
  webEnv,
  type WebRunStep,
} from './webRun';
import {
  defaultShell,
  IS_WINDOWS,
  launchSpec,
  ptyKill,
  ptySpec,
  signalTree,
  which,
} from '../../util/platform';

/**
 * Persistent PTY sessions. A session survives the phone going away:
 * output goes to a 2 MB ring buffer, and `attach(since)` replays from an offset, then streams live. Only a fixed set of
 * programs may run (claude, cursor-agent, a login shell, flutter run), always with `cwd` = a validated workspace.
 * Claude runs as a `ClaudeConversation`, whose events use the same buffer and attach path; the others run in a PTY.
 */

export const RING_BYTES = 2 * 1024 * 1024;
const MAX_SESSIONS = 12;
const EXITED_TTL_MS = 30 * 60_000;
/** Output quiet this long after a burst = the agent finished its turn / waits. */
export const IDLE_MS = 2_500;
const MIN_BURST = 200;

/** Variables a session never inherits: dashboard secrets, and an API key that would bill the CLI instead of the subscription. */
const DROP_ENV =
  /^(MASTER_KEY|HOST_AGENT_TOKEN|VAPID_PRIVATE_KEY|NTFY_TOPIC|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN)$/;

export function sessionEnv(parent: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(parent)) if (v !== undefined && !DROP_ENV.test(k)) env[k] = v;
  env.TERM = 'xterm-256color';
  env.COLORTERM = 'truecolor';
  return env;
}

/** Byte-capped scrollback with absolute offsets (characters), so a client resumes exactly where it stopped. */
export class RingBuffer {
  private chunks: { offset: number; data: string }[] = [];
  private size = 0;
  /** Offset just after the last character written. */
  end = 0;

  constructor(private readonly cap = RING_BYTES) {}

  append(data: string): number {
    const offset = this.end;
    this.chunks.push({ offset, data });
    this.size += data.length;
    this.end += data.length;
    while (this.size > this.cap && this.chunks.length > 1) {
      this.size -= this.chunks.shift()!.data.length;
    }
    return offset;
  }

  get start(): number {
    return this.chunks[0]?.offset ?? this.end;
  }

  /** Everything from `since` on. `reset` = part of it was already dropped (the client should clear its screen). */
  since(since: number): { data: string; reset: boolean; from: number } {
    const from = Math.max(since, this.start);
    let out = '';
    for (const c of this.chunks) {
      if (c.offset + c.data.length <= from) continue;
      out += c.offset >= from ? c.data : c.data.slice(from - c.offset);
    }
    return { data: out, reset: since < this.start, from };
  }
}

export type SessionEvent =
  | { t: 'data'; data: string; offset: number }
  | { t: 'reset'; offset: number }
  | { t: 'exit'; exitCode: number | null }
  | { t: 'state'; session: CockpitSession };

interface Live {
  info: CockpitSession;
  proc: NodePtyProcess | null;
  ring: RingBuffer;
  listeners: Set<(e: SessionEvent) => void>;
  bytesSinceInput: number;
  /** Set for an agent session kept on disk: how to start it again. */
  spec?: PersistedSpec;
  /** The user ended it: nothing of it is kept any more. */
  ended?: boolean;
  /** Asks left open by a restart: their answers go to the resumed agent as messages. */
  staleAsks?: Map<string, AskEvent>;
  /** The Notion env it started with, for a resume while this process runs (the spec on disk has none). */
  notionEnv?: NotionEnv;
  /** The account it runs as and who takes over at a limit (with keys; the spec on disk has none). */
  plan?: SessionAccountPlan;
  /** The last message the user sent: sent again to whoever takes over after a limit. */
  lastPrompt?: string;
  /** Told to the next agent with its first message after a change of agent. */
  pendingBrief?: string;
  /** A switch waiting for the running turn to end. */
  pendingSwitch?: SessionSwitchRequest;
  /** Accounts that hit their limit in this session, so the ladder skips them. */
  spent?: Set<string>;
  /** Its process is being stopped to free a slot (a paused chat): it no longer counts as running. */
  pausing?: boolean;
  /** Partial line of conversation output, for the limit watch. */
  lineBuf?: string;
  /** Chat ship watch: tool id to command line. */
  shipTools?: Map<string, string>;
  shipGitPending?: boolean;
  /** The engine reported its context tokens, so no estimate is needed. */
  contextReported?: boolean;
}

interface Spawned {
  proc: NodePtyProcess;
  title: string;
  /** Throwaway files of the run, removed when the process exits. */
  cleanup: () => void;
}

export interface StartInput {
  cwd: string;
  wsId: string;
  kind: SessionKind;
  deviceId?: string | undefined;
  cols: number;
  rows: number;
  /** An AI device test; `claude` only. */
  testRun?: TestRunProfile | undefined;
  /** `claude`, not a device test: the Figma bridge tools, proxied through Relay with this session's token. */
  figma?: FigmaToolsProfile | undefined;
  /** Conversation kinds with MCP: Relay's meetings tools, proxied through Relay with this session's token. */
  meetings?: MeetingsToolsProfile | undefined;
  /** Conversation kinds with MCP: the read-only notion tools, proxied through Relay with this session's token. */
  notion?: NotionToolsProfile | undefined;
  bench?: BenchToolsProfile | undefined;
  /** Conversation kinds: the Notion connection of Settings in the env (`NOTION_TOKEN`, ...), so `nts` works. Never on disk. */
  notionEnv?: NotionEnv | undefined;
  /** Resolved `flutter` target. Required for that kind; the host fills it before `start`. */
  flutter?: { flavor: string | null; mode: FlutterRunMode; ios: boolean } | undefined;
  /** Resolved `web` run (install when needed, then `run <script>`) and its port. Required for that kind. */
  web?: { steps: WebRunStep[]; port: number; script: string } | undefined;
  /** Model the session starts on (planning). Unset = `CLAUDE_SESSION_MODEL` / `CURSOR_MODEL`. */
  model?: string | undefined;
  /** `claude`: switched to (with effort) when a plan is approved. */
  execModel?: string | undefined;
  execEffort?: AgentEffort | undefined;
  execSwitch?: 'ask' | 'auto' | undefined;
  /** `claude`: `allow` allows permission asks while planning too. */
  planPermissions?: 'ask' | 'allow' | undefined;
  /** Shown in the session list (the card title for a card's agent). Unset = the program's name. */
  title?: string | undefined;
  /** `claude`: run on this provider instead of the Anthropic login (its token goes in the env, never to disk). */
  claudeBackend?: ClaudeBackendProfile | undefined;
  /** The board card this session works on. */
  cardId?: string | undefined;
  /** Agent sessions: the account to run as, and who takes over at a limit. */
  accounts?: SessionAccountPlan | undefined;
  /** A chat (not tied to a workspace): its folder, project and pin. */
  chat?: ChatMeta | undefined;
}

/** Flavored `lib/main_*.dart`, and whether `lib/main.dart` is the only entrypoint. */
export async function readRunTargets(cwd: string): Promise<RunTargets> {
  const flavors = await listEntrypoints(cwd);
  const plainMain = flavors.length === 0 && existsSync(join(cwd, 'lib', 'main.dart'));
  return { flavors, plainMain };
}

/**
 * Which entrypoint `flutter run` uses (`flutter-run-menu`: `-t lib/main_<flavor>.dart`).
 * One flavored file is that file. Several require `requested`. None falls back to `lib/main.dart`
 * only when that file exists. A requested flavor that is not on disk is refused.
 */
export function chooseRunFlavor(targets: RunTargets, requested: string | undefined): string | null {
  if (requested !== undefined) {
    if (!targets.flavors.includes(requested)) {
      throw new CockpitHostError(
        'entrypoint_missing',
        `lib/main_${requested}.dart does not exist in this workspace`,
        422,
        { flavors: targets.flavors },
      );
    }
    return requested;
  }
  if (targets.flavors.length === 1) return targets.flavors[0]!;
  if (targets.flavors.length > 1) {
    throw new CockpitHostError(
      'flavor_choice_required',
      `Choose a flavor: ${targets.flavors.join(', ')}`,
      422,
      { flavors: targets.flavors },
    );
  }
  if (targets.plainMain) return null;
  throw new CockpitHostError(
    'entrypoint_missing',
    'No lib/main.dart or lib/main_<flavor>.dart in this workspace',
    422,
    { flavors: [] },
  );
}

/**
 * `flutter run` argv. `flavor` null is an unflavored repo (`lib/main.dart`, no `-t`, no `--flavor`).
 * iOS keeps `-t` and drops `--flavor`. Debug adds no mode flag.
 */
export function flutterRunCommand(
  deviceId: string,
  spec: { flavor: string | null; mode: FlutterRunMode; ios: boolean; useFvm: boolean },
): { file: string; args: string[]; title: string } {
  if (!/^[A-Za-z0-9._:-]{1,120}$/.test(deviceId)) {
    throw new CockpitHostError('validation', 'flutter run needs a device id', 422);
  }
  if (spec.flavor !== null && !FLAVOR_RE.test(spec.flavor)) {
    throw new CockpitHostError('validation', 'Invalid flavor', 422);
  }
  const args = ['run'];
  if (spec.flavor !== null) {
    args.push('-t', `lib/main_${spec.flavor}.dart`);
    if (!spec.ios) args.push('--flavor', spec.flavor);
  }
  args.push('-d', deviceId);
  if (spec.mode === 'profile') args.push('--profile');
  if (spec.mode === 'release') args.push('--release');
  const title = spec.flavor !== null ? `Run · ${spec.flavor} · ${deviceId}` : `Run · ${deviceId}`;
  return spec.useFvm
    ? { file: 'fvm', args: ['flutter', ...args], title }
    : { file: 'flutter', args, title };
}

/** MCP tools an AI device test may use; nothing that edits files or runs a shell. A web test adds the browser. */
export const TEST_RUN_ALLOWED_TOOLS = [
  'mcp__bench',
  'mcp__marionette',
  `mcp__${PLAYWRIGHT_MCP_NAME}`,
  'Read',
  'Glob',
  'Grep',
];
export const TEST_RUN_DENIED_TOOLS = [
  'Bash',
  'Edit',
  'Write',
  'NotebookEdit',
  'WebFetch',
  'WebSearch',
  'Task',
  ...WEB_TEST_DENIED_TOOLS,
];

/**
 * Writes the MCP config of an AI device test (0600, in the OS temp dir): the bench tools (this repo's stdio server,
 * talking to the dashboard with the run's token) and, when installed, Marionette for the Flutter widget tree.
 */
export function writeTestRunMcpConfig(t: TestRunProfile): string {
  const file = join(tmpdir(), `cockpit-bench-${t.runId}.json`);
  writeFileSync(file, JSON.stringify({ mcpServers: testRunMcpServers(t) }), { mode: 0o600 });
  return file;
}

/**
 * A Cursor device test has no `--mcp-config`: it reads `<cwd>/.cursor/mcp.json`. So it gets its own empty dir in the OS
 * temp dir as cwd (the run token never lands in the repo, and the agent sees no source files). Returns that dir.
 */
export function writeCursorTestRunDir(t: TestRunProfile): string {
  const dir = mkdtempSync(join(tmpdir(), `cockpit-bench-cursor-${t.runId.slice(0, 8)}-`));
  mkdirSync(join(dir, '.cursor'), { mode: 0o700 });
  writeFileSync(
    join(dir, '.cursor', 'mcp.json'),
    JSON.stringify({ mcpServers: testRunMcpServers(t) }),
    { mode: 0o600 },
  );
  return dir;
}

/**
 * An Antigravity device test reads its MCP servers from `<cwd>/.agents/mcp_config.json` (agy has no MCP flag), so like
 * Cursor it gets its own empty dir in the OS temp dir as cwd. Returns that dir.
 */
export function writeAntigravityTestRunDir(t: TestRunProfile): string {
  const dir = mkdtempSync(join(tmpdir(), `cockpit-bench-agy-${t.runId.slice(0, 8)}-`));
  mkdirSync(join(dir, '.agents'), { mode: 0o700 });
  writeFileSync(
    join(dir, '.agents', 'mcp_config.json'),
    JSON.stringify({ mcpServers: testRunMcpServers(t) }),
    { mode: 0o600 },
  );
  return dir;
}

/**
 * Per-run agy permissions of a device test: the bench and Marionette tools, reads, nothing that edits or runs a shell
 * (the same tool set as `TEST_RUN_ALLOWED_TOOLS` for Claude), the browser tools for a web app.
 */
export const ANTIGRAVITY_TEST_SETTINGS = {
  permissions: {
    // The browser tools stand in for Marionette when the branch is a web app.
    allow: ['mcp(bench/*)', 'mcp(marionette/*)', `mcp(${PLAYWRIGHT_MCP_NAME}/*)`],
    deny: ['write_file(*)', 'command(*)', 'execute_url(*)', 'download_url(*)'],
  },
};

/**
 * The environment of a Claude Code session on another provider, as GLM (Z.ai) and DeepSeek document it: their
 * Anthropic-compatible base URL and key, and every model alias Claude Code uses pointed at the provider's models.
 * Only this session's process gets it; the user's `~/.claude` settings are not touched.
 */
export function claudeBackendEnv(b: ClaudeBackendProfile): Record<string, string> {
  const { ANTHROPIC_API_KEY: _key, ANTHROPIC_BASE_URL: _url, ...env } = sessionEnv();
  return {
    ...env,
    ANTHROPIC_BASE_URL: b.baseUrl,
    ANTHROPIC_AUTH_TOKEN: b.token,
    ANTHROPIC_MODEL: b.model,
    ANTHROPIC_DEFAULT_OPUS_MODEL: b.model,
    ANTHROPIC_DEFAULT_SONNET_MODEL: b.model,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: b.fastModel,
    CLAUDE_CODE_SUBAGENT_MODEL: b.fastModel,
  };
}

/** A TOML string (`-c key=value` parses the value as TOML): JSON's escaping is valid for a basic string. */
const toml = (v: string) => JSON.stringify(v);

/**
 * `-c` overrides that give a Codex device test the bench and Marionette MCP servers for this run only (no
 * `.codex/config.toml` is written anywhere). The run's token is scoped to this one run.
 */
export function codexTestRunArgs(t: TestRunProfile): string[] {
  const out: string[] = [];
  for (const [name, raw] of Object.entries(testRunMcpServers(t))) {
    const srv = raw as { command: string; args?: string[]; env?: Record<string, string> };
    out.push('-c', `mcp_servers.${name}.command=${toml(srv.command)}`);
    // Headless Codex cannot ask: the run's own bench and Marionette tools are approved up front (nothing else is).
    out.push('-c', `mcp_servers.${name}.default_tools_approval_mode="approve"`);
    out.push('-c', `mcp_servers.${name}.args=[${(srv.args ?? []).map(toml).join(',')}]`);
    if (srv.env) {
      const env = Object.entries(srv.env)
        .map(([k, v]) => `${k}=${toml(v)}`)
        .join(',');
      out.push('-c', `mcp_servers.${name}.env={${env}}`);
    }
  }
  return out;
}

/**
 * The MCP config of a plain Claude session with Relay's agent tools (0600, in the OS temp dir): one stdio server per
 * tool set, this repo's proxies, which call Relay with the session's token. Passed without `--strict-mcp-config`, so
 * the user's own MCP servers stay available. No Figma credential is in it.
 */
export function writeAgentToolsMcpConfig(p: {
  figma?: FigmaToolsProfile | undefined;
  meetings?: MeetingsToolsProfile | undefined;
  notion?: NotionToolsProfile | undefined;
  bench?: BenchToolsProfile | undefined;
}): string {
  const file = join(tmpdir(), `cockpit-tools-${randomUUID()}.json`);
  writeFileSync(file, JSON.stringify({ mcpServers: agentToolsServers(p) }), { mode: 0o600 });
  return file;
}

/** Relay's tool servers for a coding session (Figma, meetings, Notion, Test Bench): this repo's proxies with the session's token. */
export function agentToolsServers(p: {
  figma?: FigmaToolsProfile | undefined;
  meetings?: MeetingsToolsProfile | undefined;
  notion?: NotionToolsProfile | undefined;
  bench?: BenchToolsProfile | undefined;
}): Record<string, McpStdioServer> {
  const serverRoot = serverPackageRoot();
  const servers: Record<string, McpStdioServer> = {};
  if (p.figma) {
    servers[FIGMA_MCP_NAME] = {
      ...tsxServer(serverRoot, join(serverRoot, 'src', 'agentTools', 'figmaMcp.ts')),
      env: { FIGMA_RELAY_URL: p.figma.url, FIGMA_SESSION_TOKEN: p.figma.token },
    };
  }
  if (p.meetings) {
    servers[MEETINGS_MCP_NAME] = {
      ...tsxServer(serverRoot, join(serverRoot, 'src', 'agentTools', 'meetingsMcp.ts')),
      env: { MEETINGS_RELAY_URL: p.meetings.url, MEETINGS_SESSION_TOKEN: p.meetings.token },
    };
  }
  if (p.meetings?.relay) {
    servers[RELAY_MCP_NAME] = {
      ...tsxServer(serverRoot, join(serverRoot, 'src', 'agentTools', 'relayMcp.ts')),
      env: { RELAY_RELAY_URL: p.meetings.url, RELAY_SESSION_TOKEN: p.meetings.token },
    };
  }
  if (p.notion) {
    servers[NOTION_MCP_NAME] = {
      ...tsxServer(serverRoot, join(serverRoot, 'src', 'agentTools', 'notionMcp.ts')),
      env: { NOTION_RELAY_URL: p.notion.url, NOTION_SESSION_TOKEN: p.notion.token },
    };
  }
  if (p.bench) {
    servers[BENCH_MCP_NAME] = {
      ...tsxServer(serverRoot, join(serverRoot, 'src', 'agentTools', 'benchToolsMcp.ts')),
      env: { BENCH_RELAY_URL: p.bench.url, BENCH_SESSION_TOKEN: p.bench.token },
    };
  }
  return servers;
}

interface McpStdioServer {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

/** Which of Relay's tools a session gets, by server: the reads always, the writes only when the user allowed them. */
function agentToolSets(t: {
  figmaWrite?: boolean | undefined;
  meetingsWrite?: boolean | undefined;
  notion?: boolean | undefined;
  bench?: boolean | undefined;
}) {
  const sets: {
    server: string;
    read: readonly string[];
    write: readonly string[];
    allowWrite: boolean;
  }[] = [];
  if (t.figmaWrite !== undefined) {
    sets.push({
      server: FIGMA_MCP_NAME,
      read: FIGMA_READ_TOOLS,
      write: FIGMA_WRITE_TOOLS,
      allowWrite: t.figmaWrite,
    });
  }
  if (t.meetingsWrite !== undefined) {
    sets.push({
      server: MEETINGS_MCP_NAME,
      read: MEETINGS_READ_TOOLS,
      write: MEETINGS_WRITE_TOOLS,
      allowWrite: t.meetingsWrite,
    });
  }
  if (t.notion) {
    sets.push({ server: NOTION_MCP_NAME, read: NOTION_READ_TOOLS, write: [], allowWrite: false });
  }
  if (t.bench) {
    sets.push({ server: BENCH_MCP_NAME, read: BENCH_READ_TOOLS, write: [], allowWrite: false });
  }
  return sets;
}

/**
 * `-c` overrides that give a Codex session Relay's tools for this run only (nothing is written to `.codex/`). Headless
 * Codex cannot ask, so the reads are approved up front, and the writes too only when the user allowed them at start;
 * otherwise they are disabled.
 */
export function codexAgentToolsArgs(
  servers: Record<string, McpStdioServer>,
  t: {
    figmaWrite?: boolean | undefined;
    meetingsWrite?: boolean | undefined;
    notion?: boolean | undefined;
    bench?: boolean | undefined;
  },
): string[] {
  const out: string[] = [];
  for (const set of agentToolSets(t)) {
    const srv = servers[set.server];
    if (!srv) continue;
    const key = `mcp_servers.${set.server}`;
    out.push('-c', `${key}.command=${toml(srv.command)}`);
    out.push('-c', `${key}.args=[${srv.args.map(toml).join(',')}]`);
    if (srv.env) {
      out.push(
        '-c',
        `${key}.env={${Object.entries(srv.env)
          .map(([k, v]) => `${k}=${toml(v)}`)
          .join(',')}}`,
      );
    }
    const approved = set.allowWrite ? [...set.read, ...set.write] : set.read;
    for (const tool of approved) out.push('-c', `${key}.tools.${tool}.approval_mode="approve"`);
    if (!set.allowWrite && set.write.length > 0) {
      out.push('-c', `${key}.disabled_tools=[${set.write.map(toml).join(',')}]`);
    }
  }
  return out;
}

/** agy permission rules for Relay's tools: reads allowed, writes allowed only when the user said so, else denied. */
export function antigravityAgentToolsPermissions(t: {
  figmaWrite?: boolean | undefined;
  meetingsWrite?: boolean | undefined;
  notion?: boolean | undefined;
  bench?: boolean | undefined;
}): { allow: string[]; deny: string[] } {
  const allow: string[] = [];
  const deny: string[] = [];
  for (const set of agentToolSets(t)) {
    allow.push(...set.read.map((x) => `mcp(${set.server}/${x})`));
    (set.allowWrite ? allow : deny).push(...set.write.map((x) => `mcp(${set.server}/${x})`));
  }
  return { allow, deny };
}

const AGY_MCP_FILE = join('.agents', 'mcp_config.json');

/**
 * agy reads MCP servers only from `<workspace>/.agents/mcp_config.json` (or the user's global config, which Relay never
 * touches). So Relay adds its servers to that file for the session and takes them out again in the returned cleanup;
 * the user's own entries stay as they are. A file the repository tracks is left alone (the change could be committed),
 * as is a server name the user already uses. The file is listed in `.git/info/exclude` and kept 0600.
 */
export function addAntigravityAgentTools(
  cwd: string,
  servers: Record<string, McpStdioServer>,
): { cleanup: () => void; added: string[] } | null {
  const file = join(cwd, AGY_MCP_FILE);
  const tracked = (() => {
    try {
      return (
        execFileSync('git', ['ls-files', '--', AGY_MCP_FILE], { cwd, encoding: 'utf8' }).trim() !==
        ''
      );
    } catch {
      return false;
    }
  })();
  if (tracked) return null;
  let config: { mcpServers?: Record<string, unknown> } = {};
  const existed = existsSync(file);
  if (existed) {
    try {
      config = JSON.parse(readFileSync(file, 'utf8')) as typeof config;
    } catch {
      return null;
    }
  }
  const mine = config.mcpServers ?? {};
  const added = Object.keys(servers).filter((n) => !(n in mine));
  if (added.length === 0) return null;
  for (const n of added) mine[n] = servers[n];
  config.mcpServers = mine;
  try {
    const exclude = execFileSync('git', ['rev-parse', '--git-path', 'info/exclude'], {
      cwd,
      encoding: 'utf8',
    }).trim();
    const excludePath = join(cwd, exclude);
    const current = existsSync(excludePath) ? readFileSync(excludePath, 'utf8') : '';
    if (!current.split('\n').includes(`/${AGY_MCP_FILE}`)) {
      mkdirSync(dirname(excludePath), { recursive: true });
      writeFileSync(
        excludePath,
        `${current.replace(/\n*$/, current ? '\n' : '')}/${AGY_MCP_FILE}\n`,
      );
    }
  } catch {
    /* not a git repo: nothing to exclude from */
  }
  const createdDir = !existsSync(join(cwd, '.agents'));
  mkdirSync(join(cwd, '.agents'), { recursive: true });
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  return {
    added,
    cleanup: () => {
      try {
        const now = JSON.parse(readFileSync(file, 'utf8')) as {
          mcpServers?: Record<string, unknown>;
        };
        for (const n of added) delete now.mcpServers?.[n];
        if (!existed && Object.keys(now.mcpServers ?? {}).length === 0) {
          rmSync(file, { force: true });
          // Only an empty folder Relay made goes; anything the user put there stays.
          if (createdDir) rmdirSync(join(cwd, '.agents'));
        } else {
          writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`, { mode: 0o600 });
        }
      } catch {
        /* already gone */
      }
    },
  };
}

/** Which of Relay's tool sets a session has, and whether each may write. */
export interface AgentToolsFlags {
  config: string;
  /** Figma bridge tools; `true` = the edit tools too. Unset = no Figma server. */
  figmaWrite?: boolean | undefined;
  /** Meetings tools; `true` = link, instant call and schedule too (each asks). Unset = no meetings server. */
  meetingsWrite?: boolean | undefined;
  notion?: boolean | undefined;
  bench?: boolean | undefined;
  /** The voice assistant's chat: Relay's own lookup and (free) action tools. */
  relay?: boolean | undefined;
}

/**
 * Flags for a Claude session with Relay's tools. Reads never ask (they change nothing). Writes are never pre-approved:
 * without the session's "Agent may edit Figma" they are blocked here and hidden by
 * Relay; with it, each call asks the user.
 */
export function agentToolsArgs(
  t: AgentToolsFlags,
  alsoDenied: readonly string[] = [],
  alsoAllowed: readonly string[] = [],
): string[] {
  const allowed: string[] = [...alsoAllowed];
  const denied: string[] = [...alsoDenied];
  if (t.figmaWrite !== undefined) {
    const tool = (n: string) => `mcp__${FIGMA_MCP_NAME}__${n}`;
    allowed.push(...FIGMA_READ_TOOLS.map(tool));
    if (!t.figmaWrite) denied.push(...FIGMA_WRITE_TOOLS.map(tool));
  }
  if (t.meetingsWrite !== undefined) {
    const tool = (n: string) => `mcp__${MEETINGS_MCP_NAME}__${n}`;
    allowed.push(...MEETINGS_READ_TOOLS.map(tool));
    if (!t.meetingsWrite) denied.push(...MEETINGS_WRITE_TOOLS.map(tool));
  }
  if (t.relay) allowed.push(...RELAY_TOOLS.map((n) => `mcp__${RELAY_MCP_NAME}__${n}`));
  if (t.notion) allowed.push(...NOTION_READ_TOOLS.map((n) => `mcp__${NOTION_MCP_NAME}__${n}`));
  if (t.bench) allowed.push(...BENCH_READ_TOOLS.map((n) => `mcp__${BENCH_MCP_NAME}__${n}`));
  return [
    '--mcp-config',
    t.config,
    ...(allowed.length > 0 ? ['--allowedTools', ...allowed] : []),
    ...(denied.length > 0 ? ['--disallowedTools', ...denied] : []),
  ];
}

/** What a Claude agent session is told about Figma, every time it starts or resumes. */
export const FIGMA_BRIDGE_ONLY_PROMPT = `For anything about Figma, use only the Figma bridge tools (mcp__${FIGMA_MCP_NAME}__*), which reach the files open with the bridge plugin in Figma desktop. Never use another Figma MCP server or a Figma skill. If the bridge tools are missing, or list no file, say so and ask the user to open the bridge plugin in Figma desktop; do not switch to another Figma tool.`;

/** What a Claude agent session is told about its task checklist, which Relay shows in the sidebar and chat header. */
export const TASKS_PROMPT = `Task checklist: Relay shows the user your progress from your task tools. Before you start work that has 3 or more steps (for example creating or changing 3 or more files, or carrying out an approved plan), first create one task per step with TaskCreate (load it with ToolSearch if it is deferred). Mark each task in_progress with TaskUpdate when you start it and completed when it is done. Skip this only for quick questions and one-step changes.`;

/**
 * Flags every plain Claude agent session gets: Relay's tools when it has them, and Figma through the bridge only. The
 * user's other Figma servers and plugins (official plugin, claude.ai connector) are turned off for the session alone;
 * their other MCP servers stay.
 */
export function claudeAgentArgs(
  tools: AgentToolsFlags | undefined,
  /** Agent Reach's command when it is installed (`agentReach.ts`): pasted links are read with it. */
  reach: string | null = agentReachCommand(),
): string[] {
  const settings = {
    enabledPlugins: Object.fromEntries(OTHER_FIGMA_PLUGINS.map((p) => [p, false])),
  };
  // Reading a link never changes anything, so its commands do not ask.
  const reachAllowed = reach ? [`Bash(${reach}:*)`] : [];
  return [
    ...(tools
      ? agentToolsArgs(tools, OTHER_FIGMA_MCP_SERVERS, reachAllowed)
      : [
          '--disallowedTools',
          ...OTHER_FIGMA_MCP_SERVERS,
          ...(reachAllowed.length ? ['--allowedTools', ...reachAllowed] : []),
        ]),
    '--settings',
    JSON.stringify(settings),
    '--append-system-prompt',
    [
      FIGMA_BRIDGE_ONLY_PROMPT,
      TASKS_PROMPT,
      relayActionsInstruction(),
      relayCalloutsInstruction(),
      ...(reach ? [agentReachPrompt(reach)] : []),
    ].join('\n\n'),
  ];
}

function testRunMcpServers(t: TestRunProfile): Record<string, unknown> {
  const serverRoot = serverPackageRoot();
  const script = join(serverRoot, 'src', 'agentTools', 'benchMcp.ts');
  const servers: Record<string, unknown> = {
    bench: {
      ...tsxServer(serverRoot, script),
      env: { BENCH_URL: t.benchUrl, BENCH_TOKEN: t.token, BENCH_RUN: t.runId },
    },
  };
  // A web app: the browser instead of the Flutter widget tree.
  if (t.web) {
    servers[PLAYWRIGHT_MCP_NAME] = playwrightServer(
      t.runId,
      t.web.url,
      (s) => tsxServer(serverRoot, s),
      serverRoot,
    );
    return servers;
  }
  const marionette = whichSync('marionette_mcp');
  // On Windows the pub launcher is a `.bat`, which an MCP client cannot start without cmd.exe.
  if (marionette) {
    servers.marionette = /\.(cmd|bat)$/i.test(marionette)
      ? { command: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', marionette] }
      : { command: marionette, args: [] };
  }
  return servers;
}

/**
 * An MCP server that runs one of this repo's TypeScript files: this Node with tsx's CLI file. Not
 * `node_modules/.bin/tsx`: on Windows that is a sh shim next to `tsx.CMD`, and an MCP client starts neither without a
 * shell.
 */
function tsxServer(serverRoot: string, script: string): { command: string; args: string[] } {
  const req = createRequire(join(serverRoot, 'package.json'));
  const pkgFile = req.resolve('tsx/package.json');
  const bin = (
    JSON.parse(readFileSync(pkgFile, 'utf8')) as { bin: string | Record<string, string> }
  ).bin;
  const cli = typeof bin === 'string' ? bin : (bin.tsx ?? './dist/cli.mjs');
  return { command: process.execPath, args: [join(dirname(pkgFile), cli), script] };
}

/** `apps/server`, found from this module whether it runs from `src/` (tsx) or the `dist/` bundle. */
function serverPackageRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const pkg = join(dir, 'package.json');
    if (existsSync(pkg)) {
      try {
        if ((JSON.parse(readFileSync(pkg, 'utf8')) as { name?: string }).name === '@relay/server')
          return dir;
      } catch {
        /* keep walking */
      }
    }
    dir = dirname(dir);
  }
  throw new CockpitHostError(
    'bench_tools_missing',
    'The bench tools could not be found next to the server.',
    500,
  );
}

function whichSync(bin: string): string | null {
  const found = which(bin);
  if (found) return found;
  // `dart pub global activate` puts its launchers in ~/.pub-cache/bin, or %LOCALAPPDATA%\Pub\Cache\bin on Windows.
  const pubBin =
    IS_WINDOWS && process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, 'Pub', 'Cache', 'bin')
      : join(homedir(), '.pub-cache', 'bin');
  return which(bin, pubBin);
}

/**
 * Which program a kind runs. Pure; exported for tests. Agents start in plan mode: nothing is edited until the user
 * approves a plan in the session. Claude runs as a `ClaudeConversation` (a document with its own approval channel).
 * Cursor runs as a `CursorConversation`: one headless `cursor-agent -p` per turn, so `args` here are its per-turn
 * extras; the driver adds plan mode, `--force` after approval and `--resume`.
 */
export function commandFor(
  kind: SessionKind,
  cwd: string,
  deviceId: string | undefined,
  // Windows ignores $SHELL: under Git Bash it is an MSYS path (`/usr/bin/bash`) that ConPTY cannot start.
  shell = (IS_WINDOWS ? undefined : process.env.SHELL) || defaultShell().file,
  testRunMcpConfig?: string,
  flutter?: { flavor: string | null; mode: FlutterRunMode; ios: boolean },
  cursorTestModel?: CursorTestModel,
  /** The model a plain agent session starts on (planning). */
  agentModel?: string,
  /** A plain Claude session with Relay's tools (Figma, meetings…): its MCP config file and what may write. */
  tools?: AgentToolsFlags,
  web?: { steps: WebRunStep[]; script: string },
): { file: string; args: string[]; title: string } {
  switch (kind) {
    case 'web': {
      const last = web?.steps.at(-1);
      if (!web || !last) throw new CockpitHostError('validation', 'A web run needs a script', 422);
      return { file: last.file, args: last.args, title: `Web · ${web.script}` };
    }
    case 'claude':
      if (testRunMcpConfig) {
        return {
          file: CLAUDE_BIN,
          args: [
            '-p',
            '--input-format',
            'stream-json',
            '--output-format',
            'stream-json',
            '--verbose',
            '--model',
            CLAUDE_SESSION_MODEL,
            '--permission-mode',
            'default',
            '--permission-prompt-tool',
            'stdio',
            '--strict-mcp-config',
            '--mcp-config',
            testRunMcpConfig,
            '--allowedTools',
            ...TEST_RUN_ALLOWED_TOOLS,
            '--disallowedTools',
            ...TEST_RUN_DENIED_TOOLS,
          ],
          title: 'Claude · device test',
        };
      }
      return {
        file: CLAUDE_BIN,
        args: [
          '-p',
          '--input-format',
          'stream-json',
          '--output-format',
          'stream-json',
          '--verbose',
          '--model',
          agentModel ?? CLAUDE_SESSION_MODEL,
          '--permission-mode',
          'plan',
          '--permission-prompt-tool',
          'stdio',
          ...claudeAgentArgs(tools),
        ],
        title: 'Claude',
      };
    case 'cursor':
      if (cursorTestModel) {
        // Not plan mode: the tester must call the bench tools without a human approving a plan. No `--force`.
        return {
          file: CURSOR_BIN,
          args: ['--model', cursorTestModel, '--approve-mcps'],
          title: 'Cursor · device test',
        };
      }
      return {
        file: CURSOR_BIN,
        args: ['--model', agentModel ?? CURSOR_MODEL],
        title: 'Cursor',
      };
    case 'antigravity':
      // The driver adds the stream formats, mode, per-run permissions and `--conversation`. Unset model = agy's own.
      return {
        file: ANTIGRAVITY_BIN,
        args: agentModel && agentModel !== ANTIGRAVITY_MODEL ? ['--model', agentModel] : [],
        title: 'Antigravity',
      };
    case 'codex':
      // The driver adds exec/resume, the sandbox and the prompt. Unset model = Codex's own default.
      return {
        file: CODEX_BIN,
        args: agentModel && agentModel !== CODEX_MODEL ? ['-m', agentModel] : [],
        title: 'Codex',
      };
    case 'shell': {
      const fallback = defaultShell();
      return /\/(zsh|bash|fish|sh)$/.test(shell)
        ? { file: shell, args: ['-l'], title: 'Terminal' }
        : { ...fallback, title: 'Terminal' };
    }
    case 'flutter': {
      if (!flutter) {
        throw new CockpitHostError('validation', 'flutter run needs a resolved target', 422);
      }
      if (!deviceId) {
        throw new CockpitHostError('validation', 'flutter run needs a device id', 422);
      }
      const useFvm = existsSync(join(cwd, '.fvmrc')) || existsSync(join(cwd, '.fvm'));
      return flutterRunCommand(deviceId, { ...flutter, useFvm });
    }
  }
}

/** A dev server's environment: the session's, without Relay's own `NODE_ENV` (production in a release), plus its port. */
function devServerEnv(port: number): Record<string, string> {
  const { NODE_ENV: _drop, ...env } = sessionEnv();
  return { ...env, ...webEnv(port) };
}

type Conversation =
  ClaudeConversation | CursorConversation | AntigravityConversation | CodexConversation;
const isConversation = (p: NodePtyProcess | null): p is Conversation =>
  p instanceof ClaudeConversation ||
  p instanceof CursorConversation ||
  p instanceof AntigravityConversation ||
  p instanceof CodexConversation;

/** How long a stopped process gets to exit before it is killed outright. */
const STOP_GRACE_MS = 3_000;

/**
 * Stop a session's process. An interactive shell ignores SIGTERM, so it gets SIGHUP first, as when a terminal window
 * closes. Whatever is still `alive` after the grace period is killed with SIGKILL.
 */
function stopProcess(proc: NodePtyProcess, alive: () => boolean): void {
  if (isConversation(proc)) {
    proc.kill();
    return;
  }
  if (proc instanceof ChainedPty) proc.stop();
  signalTree(proc.pid, 'SIGHUP', () => ptyKill(proc, 'SIGHUP'));
  signalTree(proc.pid, 'SIGTERM', () => ptyKill(proc, 'SIGTERM'));
  setTimeout(() => {
    if (alive()) signalTree(proc.pid, 'SIGKILL', () => ptyKill(proc, 'SIGKILL'));
  }, STOP_GRACE_MS).unref();
}

export class SessionManager {
  private readonly pty: NodePtyModule | null;
  private readonly sessions = new Map<string, Live>();
  private readonly timer: NodeJS.Timeout;
  private readonly shipWatch: ChatShipWatcher;

  constructor(
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
    pty?: NodePtyModule | null,
    /** Agent sessions kept on disk until ended. Unset = memory only. */
    private readonly store: SessionStore | null = null,
  ) {
    this.pty = pty === undefined ? loadNodePty(log) : pty;
    this.shipWatch = new ChatShipWatcher({
      now: () => this.now(),
      setShip: (id, ship) => {
        const live = this.sessions.get(id);
        if (live) this.setState(live, { ship });
      },
      record: (id, line) => {
        const live = this.sessions.get(id);
        if (live) this.record(live, line);
      },
    });
    this.shipWatch.start(() => this.sessions.values());
    this.timer = setInterval(() => this.tick(), 1_000);
    this.timer.unref();
    this.restore();
  }

  /** Sessions from before a restart: their chat replays, their process starts again on the next message. */
  private restore(): void {
    if (!this.store) return;
    for (const p of this.store.loadAll()) {
      if (this.sessions.has(p.info.id)) continue;
      const ring = new RingBuffer();
      if (p.events) ring.append(p.events);
      this.sessions.set(p.info.id, {
        info: {
          ...p.info,
          state: 'exited',
          waiting: false,
          restorable: true,
        },
        proc: null,
        ring,
        listeners: new Set(),
        bytesSinceInput: 0,
        spec: p.spec,
        staleAsks: openAsks(p.events),
        ...(p.spec.brief ? { pendingBrief: p.spec.brief } : {}),
      });
    }
  }

  private emit(s: Live, e: SessionEvent): void {
    for (const l of s.listeners) {
      try {
        l(e);
      } catch {
        /* a broken listener must not stop the session */
      }
    }
  }

  private setState(s: Live, patch: Partial<CockpitSession>): void {
    s.info = { ...s.info, ...patch };
    this.persist(s);
    this.emit(s, { t: 'state', session: s.info });
  }

  /** Session output: kept in the replay ring, on disk for a kept session, and sent to its viewers. */
  private record(s: Live, data: string): void {
    const offset = s.ring.append(data);
    if (s.spec && !s.ended) this.store?.appendEvents(s.info.id, data);
    this.emit(s, { t: 'data', data, offset });
  }

  private persist(s: Live): void {
    if (s.spec && !s.ended) this.store?.saveMeta(s.info, s.spec);
  }

  /** Idle detection + pruning of long-exited sessions. */
  private tick(): void {
    const now = this.now();
    for (const [id, s] of this.sessions) {
      if (s.info.state === 'exited') {
        // A kept agent session stays until the user ends it.
        if (s.spec && !s.ended) continue;
        if (now - (s.info.lastOutputAt ?? s.info.startedAt) > EXITED_TTL_MS)
          this.sessions.delete(id);
        continue;
      }
      // A conversation reports its own state; a long silent tool call is not "finished".
      if (isConversation(s.proc)) continue;
      const quiet = s.info.lastOutputAt !== null && now - s.info.lastOutputAt >= IDLE_MS;
      if (quiet && s.info.state === 'running') {
        const agent = isConversationKind(s.info.kind);
        this.setState(s, { state: 'idle', waiting: agent && s.bytesSinceInput >= MIN_BURST });
      }
    }
  }

  private checkCapacity(): void {
    const running = () =>
      [...this.sessions.values()].filter((s) => s.info.state !== 'exited' && !s.pausing);
    if (running().length < MAX_SESSIONS) return;
    // A chat that is not working right now pauses to make room: its conversation resumes on its next message.
    const idleChat = running()
      .filter((s) => s.info.chat && s.spec && s.proc && s.info.state !== 'running')
      .sort(
        (a, b) =>
          (a.info.lastOutputAt ?? a.info.startedAt) - (b.info.lastOutputAt ?? b.info.startedAt),
      )[0];
    if (idleChat) {
      this.pause(idleChat.info.id);
      return;
    }
    throw new CockpitHostError('too_many_sessions', 'Too many sessions: close one first.', 409);
  }

  /**
   * Stops a kept session's process but keeps the session: the chat stays listed and its conversation resumes on the
   * next message. A session that is not kept (terminal, run) cannot pause.
   */
  pause(id: string): void {
    const s = this.live(id);
    if (!s.spec || s.ended) {
      throw new CockpitHostError('not_pausable', 'Only agent chats can be stopped and kept.', 409);
    }
    const proc = s.proc;
    if (!proc) return;
    s.pausing = true;
    stopProcess(proc, () => s.proc === proc);
  }

  /**
   * Turns a kept session's Figma edit tools on or off. Claude reads its tools when it starts, so a running agent
   * stops (as on pause) and its next message resumes the same conversation with the new tools. Refused mid-turn.
   */
  setFigmaWrite(id: string, write: boolean): CockpitSession {
    const s = this.live(id);
    if (!s.spec || s.ended || !s.spec.figma) {
      throw new CockpitHostError(
        'figma_unavailable',
        'This chat was started without the Figma tools. Start a new Claude chat to use Figma.',
        409,
      );
    }
    if (s.proc && s.info.state === 'running') {
      throw new CockpitHostError(
        'session_busy',
        'The agent is working: wait for it to finish its turn, then try again.',
        409,
      );
    }
    if (s.spec.figma.write !== write) {
      s.spec = { ...s.spec, figma: { ...s.spec.figma, write } };
      this.persist(s);
      if (s.proc) this.pause(id);
    }
    return s.info;
  }

  /** Renames a session, changes a chat's project or pin, or marks its finished turn seen. Kept sessions save it at once. */
  update(id: string, patch: SessionUpdate): CockpitSession {
    const s = this.live(id);
    const next: Partial<CockpitSession> = {};
    if (patch.title !== undefined) next.title = patch.title;
    if (patch.titleSource !== undefined) next.titleSource = patch.titleSource;
    // Only a finished turn can be seen: a question still needs an answer, and a working agent has nothing to see yet.
    if (patch.seen && s.info.waiting && s.info.asking === false) next.seen = true;
    if (patch.chat) {
      if (!s.info.chat)
        throw new CockpitHostError('not_a_chat', 'This session is not a chat.', 409);
      const merged: Record<string, unknown> = { ...s.info.chat, ...patch.chat };
      // null / undefined = take the field away (a chat leaves its project).
      for (const k of Object.keys(merged)) if (merged[k] == null) delete merged[k];
      next.chat = merged as ChatMeta;
    }
    if (patch.ship?.doneAt != null) {
      if (!s.info.chat)
        throw new CockpitHostError('not_a_chat', 'This session is not a chat.', 409);
      next.ship = { prs: s.info.ship?.prs ?? [], ...s.info.ship, doneAt: patch.ship.doneAt };
    }
    this.setState(s, next);
    return s.info;
  }

  start(i: StartInput): CockpitSession {
    if (!this.pty && !isConversationKind(i.kind))
      throw new CockpitHostError('pty_unavailable', 'node-pty is not installed on the host.', 409);
    this.checkCapacity();
    if (i.testRun && !isConversationKind(i.kind)) {
      throw new CockpitHostError('validation', 'A device test runs in an agent session.', 422);
    }
    const spawned = this.spawn(i);
    const id = randomUUID();
    // A device test runs on a throwaway token and directory: nothing of it is kept.
    const spec: PersistedSpec | undefined =
      this.store && !i.testRun && isConversationKind(i.kind)
        ? {
            cwd: i.cwd,
            wsId: i.wsId,
            kind: i.kind,
            ...(i.model ? { model: i.model } : {}),
            ...(i.execModel ? { execModel: i.execModel } : {}),
            ...(i.execEffort ? { execEffort: i.execEffort } : {}),
            ...(i.execSwitch ? { execSwitch: i.execSwitch } : {}),
            ...(i.planPermissions ? { planPermissions: i.planPermissions } : {}),
            ...(i.claudeBackend && i.kind === 'claude'
              ? { backend: i.claudeBackend.provider }
              : {}),
            ...(i.figma ? { figma: i.figma } : {}),
            ...(i.meetings ? { meetings: i.meetings } : {}),
            ...(i.notion ? { notion: i.notion } : {}),
            ...(i.bench ? { bench: i.bench } : {}),
            ...(i.accounts ? { accounts: planWithoutKeys(i.accounts) } : {}),
          }
        : undefined;
    const s: Live = {
      info: {
        id,
        workspaceId: i.wsId,
        kind: i.kind,
        title: i.title?.trim() || spawned.title,
        state: isConversationKind(i.kind) ? 'idle' : 'running',
        waiting: false,
        exitCode: null,
        startedAt: this.now(),
        lastOutputAt: null,
        cols: i.cols,
        rows: i.rows,
        ...(i.cardId ? { cardId: i.cardId } : {}),
        ...(i.chat ? { chat: i.chat } : {}),
        ...(i.accounts?.current.account
          ? { account: { id: i.accounts.current.account.id, label: i.accounts.current.label } }
          : {}),
        // Agents start in plan mode; a device test runs without one.
        ...(isConversationKind(i.kind) && ENGINE_CAPS[i.kind].planApproval && !i.testRun
          ? { planning: true }
          : {}),
      },
      proc: null,
      ring: new RingBuffer(),
      listeners: new Set(),
      bytesSinceInput: 0,
      ...(spec ? { spec } : {}),
      ...(i.accounts ? { plan: i.accounts } : {}),
      ...(i.notionEnv && isConversationKind(i.kind) && !i.testRun
        ? { notionEnv: i.notionEnv }
        : {}),
    };
    this.sessions.set(id, s);
    this.persist(s);
    this.wire(s, spawned);
    this.log.info({ id, kind: i.kind, ws: i.wsId }, 'cockpit session started');
    return s.info;
  }

  /** Starts the program of a session. `resume` continues a kept conversation (`--resume`). */
  private spawn(
    i: StartInput,
    resume?: {
      id: string | undefined;
      mode: ConversationMode | undefined;
      /** Claude: resume `id` only up to this message, as a new session (an edited prompt). */
      forkAt?: string | undefined;
    },
  ): Spawned {
    const cursorTest = i.testRun && i.kind === 'cursor' ? i.testRun : null;
    const agyTest = i.testRun && i.kind === 'antigravity' ? i.testRun : null;
    const codexTest = i.testRun && i.kind === 'codex' ? i.testRun : null;
    const mcpConfig =
      i.testRun && i.kind === 'claude' ? writeTestRunMcpConfig(i.testRun) : undefined;
    // Relay's tools are for coding sessions; a device test keeps its own strict tool set.
    const wantTools =
      (i.figma || i.meetings || i.notion || i.bench) &&
      isConversationKind(i.kind) &&
      ENGINE_CAPS[i.kind].mcp &&
      !i.testRun;
    const toolFlags = {
      figmaWrite: i.figma?.write,
      meetingsWrite: i.meetings?.write,
      relay: !!i.meetings?.relay,
      notion: !!i.notion,
      bench: !!i.bench,
    };
    const toolsConfig =
      wantTools && i.kind === 'claude'
        ? writeAgentToolsMcpConfig({
            figma: i.figma,
            meetings: i.meetings,
            notion: i.notion,
            bench: i.bench,
          })
        : undefined;
    const toolServers =
      wantTools && i.kind !== 'claude'
        ? agentToolsServers({
            figma: i.figma,
            meetings: i.meetings,
            notion: i.notion,
            bench: i.bench,
          })
        : null;
    // agy only reads them from the workspace: added for the session, taken out again in cleanup.
    const agyTools =
      toolServers && i.kind === 'antigravity' ? addAntigravityAgentTools(i.cwd, toolServers) : null;
    const cmd = commandFor(
      i.kind,
      i.cwd,
      i.deviceId,
      undefined,
      mcpConfig,
      i.flutter,
      cursorTest?.cursorModel,
      i.model,
      toolsConfig ? { config: toolsConfig, ...toolFlags } : undefined,
      i.web,
    );
    if (agyTest) {
      // A device test runs on agy's default model, like Cursor's on its own short list.
      cmd.args = [];
      cmd.title = 'Antigravity · device test';
    }
    if (toolServers && i.kind === 'codex')
      cmd.args.push(...codexAgentToolsArgs(toolServers, toolFlags));
    if (codexTest) {
      // A device test runs on Codex's default model, read-only, with the bench tools of this run.
      cmd.args = codexTestRunArgs(codexTest);
      cmd.title = 'Codex · device test';
    }
    if (resume && i.kind === 'claude') {
      const at = cmd.args.indexOf('--permission-mode');
      if (at >= 0 && resume.mode) cmd.args[at + 1] = claudeCliMode(resume.mode);
      if (resume.id) cmd.args.push('--resume', resume.id);
      if (resume.id && resume.forkAt)
        cmd.args.push('--resume-session-at', resume.forkAt, '--fork-session');
    }
    const cwd = cursorTest
      ? writeCursorTestRunDir(cursorTest)
      : agyTest
        ? writeAntigravityTestRunDir(agyTest)
        : i.cwd;
    const testDir = cursorTest ?? agyTest;
    // flutter and fvm are `.bat` launchers on Windows, which ConPTY cannot start directly.
    const ptyCmd = ptySpec(cmd.file, cmd.args);
    // An agent runs as its session's account: that account's login home (or key) on top of the session env.
    const run = i.accounts?.current.account;
    // The Notion connection of Settings, for command-line Notion tools (`nts`); a device test gets none.
    const notionVars = isConversationKind(i.kind) && !i.testRun ? notionEnvVars(i.notionEnv) : {};
    const agentEnv = (base: Record<string, string>): Record<string, string> =>
      run && isConversationKind(i.kind)
        ? (accountEnv(i.kind, run, { ...base, ...notionVars }) as Record<string, string>)
        : { ...base, ...notionVars };
    let proc: NodePtyProcess;
    try {
      proc =
        i.kind === 'codex'
          ? new CodexConversation({
              file: cmd.file,
              args: cmd.args,
              cwd,
              env: agentEnv(sessionEnv()),
              ...(i.model ? { model: i.model } : {}),
              ...(codexTest
                ? { startMode: 'acceptEdits' as const, readOnly: true }
                : {
                    startMode: resume?.mode ?? ('plan' as const),
                    ...(resume?.id ? { resumeId: resume.id } : {}),
                  }),
            })
          : i.kind === 'antigravity'
            ? new AntigravityConversation({
                file: cmd.file,
                args: cmd.args,
                cwd,
                env: agentEnv(sessionEnv()),
                ...(i.model ? { model: i.model } : {}),
                ...(agyTest
                  ? { startMode: 'acceptEdits' as const, fixedSettings: ANTIGRAVITY_TEST_SETTINGS }
                  : {
                      ...(agyTools
                        ? { toolPermissions: antigravityAgentToolsPermissions(toolFlags) }
                        : {}),
                      startMode: resume?.mode ?? ('plan' as const),
                      ...(resume?.id ? { resumeId: resume.id } : {}),
                    }),
              })
            : i.kind === 'cursor'
              ? new CursorConversation({
                  file: cmd.file,
                  args: cmd.args,
                  cwd,
                  env: agentEnv(sessionEnv()),
                  ...(i.model ? { model: i.model } : {}),
                  ...(cursorTest
                    ? { startMode: 'acceptEdits' as const }
                    : {
                        startMode: resume?.mode ?? ('plan' as const),
                        forceAfterPlan: true,
                        ...(resume?.id ? { resumeId: resume.id } : {}),
                      }),
                })
              : i.kind === 'web' && i.web
                ? new ChainedPty(
                    i.web.steps,
                    (step, cols, rows) => {
                      const spec = ptySpec(step.file, step.args);
                      return this.pty!.spawn(spec.file, spec.args, {
                        name: 'xterm-256color',
                        cols,
                        rows,
                        cwd,
                        env: devServerEnv(i.web!.port),
                      });
                    },
                    { cols: i.cols, rows: i.rows },
                  )
                : i.kind === 'claude'
                  ? new ClaudeConversation({
                      file: cmd.file,
                      args: cmd.args,
                      cwd: i.cwd,
                      env: i.claudeBackend
                        ? { ...claudeBackendEnv(i.claudeBackend), ...notionVars }
                        : agentEnv(sessionEnv()),
                      ...(i.model ? { model: i.model } : {}),
                      ...(i.execModel ? { execModel: i.execModel } : {}),
                      ...(i.execEffort ? { execEffort: i.execEffort } : {}),
                      ...(i.execSwitch ? { execSwitch: i.execSwitch } : {}),
                      ...(i.planPermissions ? { planPermissions: i.planPermissions } : {}),
                      ...(resume?.mode ? { startMode: resume.mode } : {}),
                    })
                  : this.pty!.spawn(ptyCmd.file, ptyCmd.args, {
                      name: 'xterm-256color',
                      cols: i.cols,
                      rows: i.rows,
                      cwd,
                      env: sessionEnv(),
                    });
    } catch (e) {
      if (testDir) rmSync(cwd, { recursive: true, force: true });
      agyTools?.cleanup();
      if (mcpConfig) rmSync(mcpConfig, { force: true });
      if (toolsConfig) rmSync(toolsConfig, { force: true });
      if (i.testRun?.web) rmSync(webRunDir(i.testRun.runId), { recursive: true, force: true });
      throw new CockpitHostError(
        'spawn_failed',
        `${cmd.file} could not start: ${(e as Error).message}`,
        409,
      );
    }
    return {
      proc,
      title: cmd.title,
      cleanup: () => {
        // The run token in the Cursor test dir dies with the session.
        if (testDir) rmSync(cwd, { recursive: true, force: true });
        // Relay's servers come out of the workspace's agy config; the user's own entries stay.
        agyTools?.cleanup();
        // So does the Claude one's MCP config (its tokens die with the session in Relay too).
        if (mcpConfig) rmSync(mcpConfig, { force: true });
        if (toolsConfig) rmSync(toolsConfig, { force: true });
        // The web test's browser folder: its guard and screenshots (evidence was copied on each mark).
        if (i.testRun?.web) rmSync(webRunDir(i.testRun.runId), { recursive: true, force: true });
      },
    };
  }

  private wire(s: Live, spawned: Spawned): void {
    const proc = spawned.proc;
    s.proc = proc;
    if (isConversation(proc)) {
      proc.onStatus(({ working, waiting, asking }) => {
        if (s.proc !== proc) return;
        // `seen` belongs to one finished turn: a question, or any turn not finished, starts unseen again.
        const seen = waiting && !asking && s.info.seen === true;
        this.setState(s, { state: working ? 'running' : 'idle', waiting, asking, seen });
        // A switch asked for "after this turn" happens once the agent stops working.
        if (!working && s.pendingSwitch) {
          const req = s.pendingSwitch;
          delete s.pendingSwitch;
          queueMicrotask(() => this.applySwitch(s, req, 'manual'));
        }
      });
      if (s.spec) {
        proc.onResumeId((resumeId) => {
          if (!s.spec || s.spec.resumeId === resumeId) return;
          s.spec = { ...s.spec, resumeId };
          // In the log too: each prompt version keeps the thread it runs on (`promptBranches.ts`).
          this.record(s, eventLine({ k: 'thread', kind: s.spec.kind, id: resumeId }, this.now()));
          this.persist(s);
        });
        proc.onMode((mode) => {
          if (!s.spec) return;
          s.spec = { ...s.spec, mode };
          if (s.info.planning !== undefined) this.setState(s, { planning: mode === 'plan' });
          else this.persist(s);
        });
      }
    }
    const watchUrl = s.info.kind === 'web' ? this.watchPreview(s, proc) : null;
    proc.onData((data) => {
      // Ignore a process that was replaced (a restart of a kept session).
      if (s.proc !== proc) return;
      watchUrl?.(data);
      if (isConversation(proc)) this.watchLimit(s, data);
      s.bytesSinceInput += data.length;
      const wasIdle = s.info.state !== 'running';
      s.info = { ...s.info, lastOutputAt: this.now() };
      this.record(s, data);
      if (wasIdle && !isConversation(proc)) {
        this.setState(s, { state: 'running', waiting: false });
      }
    });
    proc.onExit(({ exitCode }) => {
      spawned.cleanup();
      if (s.proc !== proc) return;
      s.proc = null;
      delete s.pausing;
      this.setState(s, {
        state: 'exited',
        waiting: false,
        exitCode,
        lastOutputAt: this.now(),
        ...(s.spec && !s.ended ? { restorable: true } : {}),
      });
      // A kept session only pauses: its viewers stay attached for when it resumes.
      if (!s.info.restorable) this.emit(s, { t: 'exit', exitCode });
    });
  }

  /**
   * A web session's preview: the address its output names, else (every 10 s, for 5 minutes) the port its process group
   * listens on. Shown at once, then marked `frameBlocked` when the page's headers refuse an iframe.
   */
  private watchPreview(s: Live, proc: NodePtyProcess): (data: string) => void {
    const watcher = new DevUrlWatcher();
    let found = false;
    let tries = 0;
    const poll = setInterval(() => {
      if (found || s.proc !== proc || ++tries > 30) {
        clearInterval(poll);
        return;
      }
      void listeningUrl(proc.pid).then((u) => u && settle(u));
    }, 10_000);
    poll.unref();
    const settle = (url: string) => {
      if (found || s.proc !== proc) return;
      found = true;
      clearInterval(poll);
      this.setState(s, { preview: { url, frameBlocked: false } });
      // Until the page answers for real (every 5 s, for 3 minutes): a cold Nuxt/Next compile takes a while.
      const probe = async () => {
        for (let i = 0; i < 36 && s.proc === proc; i++) {
          const frameBlocked = await probeFrameBlocked(url);
          if (frameBlocked !== null) {
            if (frameBlocked && s.proc === proc)
              this.setState(s, { preview: { url, frameBlocked } });
            return;
          }
          await new Promise((r) => setTimeout(r, 5_000).unref());
        }
      };
      void probe();
    };
    return (data) => {
      if (found) return;
      const url = watcher.feed(data);
      if (url) settle(url);
    };
  }

  /** Starts the agent of a kept session again, continuing its conversation. */
  private revive(s: Live): void {
    const spec = s.spec;
    if (!spec || s.ended)
      throw new CockpitHostError('session_exited', 'The session has ended.', 409);
    if (!existsSync(spec.cwd)) {
      throw new CockpitHostError(
        'session_exited',
        'The folder of this session is gone, so it cannot continue. Start a new one.',
        409,
      );
    }
    if (spec.backend) {
      // Its provider token is not kept on disk, so Relay starts it again with the current key (Settings > AI).
      throw new CockpitHostError(
        'session_exited',
        'This session ran on another provider and cannot continue after a restart. Start a new one.',
        409,
      );
    }
    this.checkCapacity();
    const spawned = this.spawn(
      {
        cwd: spec.cwd,
        wsId: spec.wsId,
        kind: spec.kind,
        cols: s.info.cols,
        rows: s.info.rows,
        model: spec.model,
        execModel: spec.execModel,
        execEffort: spec.execEffort,
        execSwitch: spec.execSwitch,
        planPermissions: spec.planPermissions,
        // The same tools and tokens as at start: the resumed conversation keeps using them.
        figma: spec.figma,
        meetings: spec.meetings,
        notion: spec.notion,
        bench: spec.bench,
        notionEnv: s.notionEnv,
        accounts: this.reviveAccounts(s),
      },
      { id: spec.resumeId, mode: spec.mode, forkAt: spec.forkAt },
    );
    // The fork is made: from here on the new session id is the one to resume.
    if (spec.forkAt) {
      const { forkAt: _f, ...kept } = spec;
      s.spec = kept;
    }
    const { restorable: _r, ...rest } = s.info;
    s.info = { ...rest, state: 'idle', waiting: false, exitCode: null };
    this.wire(s, spawned);
    this.persist(s);
    this.emit(s, { t: 'state', session: s.info });
    this.log.info({ id: s.info.id, kind: spec.kind }, 'cockpit session resumed');
  }

  list(): CockpitSession[] {
    return [...this.sessions.values()].map((s) => s.info).sort((a, b) => a.startedAt - b.startedAt);
  }

  /** Agent sessions kept on disk, with how they resume (chat storage reads their transcripts). */
  kept(): { info: CockpitSession; spec: PersistedSpec }[] {
    const out: { info: CockpitSession; spec: PersistedSpec }[] = [];
    for (const s of this.sessions.values())
      if (s.spec && !s.ended) out.push({ info: s.info, spec: s.spec });
    return out;
  }

  private live(id: string): Live {
    const s = this.sessions.get(id);
    if (!s) throw new CockpitHostError('session_not_found', 'Unknown session.', 404);
    return s;
  }

  input(id: string, data: string): void {
    const s = this.live(id);
    if (!s.proc) this.revive(s);
    const proc = s.proc!;
    s.bytesSinceInput = 0;
    // A conversation decides for itself: a mode change, for one, is not the user answering.
    if (s.info.waiting && !isConversation(proc)) {
      this.setState(s, { waiting: false });
    }
    // Whatever comes back from this input is a new turn the user has not seen yet.
    if (s.info.seen) this.setState(s, { seen: false });
    for (const d of this.settleStale(s, data) ?? [data]) {
      const out = this.notePrompt(s, d);
      if (out !== null) proc.write(out);
    }
  }

  /**
   * A prompt is remembered (sent again to whoever takes over after a limit), and after a change of agent the first
   * one carries the handoff brief. A simulated limit (`RELAY_SIMULATE_LIMIT`) fails the turn here, like the CLI would.
   */
  private notePrompt(s: Live, data: string): string | null {
    if (!isConversationKind(s.info.kind) || !data.startsWith('{')) return data;
    let cmd: ConversationCommand | null = null;
    try {
      const parsed = ConversationCommandSchema.safeParse(JSON.parse(data));
      if (parsed.success) cmd = parsed.data;
    } catch {
      return data;
    }
    if (cmd?.type !== 'prompt') return data;
    // The checkpoint before this prompt goes in the log just ahead of it; the agent only gets the message.
    const { checkpoint: cp, ...prompt } = cmd;
    if (cp) this.record(s, eventLine({ k: 'checkpoint', n: cp.n, head: cp.head }, this.now()));
    if (cp) data = JSON.stringify(prompt);
    s.lastPrompt = cmd.text;
    const sim = simulatedLimit(rungKey(s.plan?.current ?? { kind: s.info.kind, label: '' }));
    if (sim) {
      this.record(s, eventLine({ k: 'user', text: cmd.text }, this.now()));
      queueMicrotask(() =>
        this.record(s, eventLine({ k: 'turn', outcome: 'failed', message: sim }, this.now())),
      );
      return null;
    }
    if (!s.pendingBrief) return data;
    const text = `${s.pendingBrief}\n\n---\n\n${cmd.text}`;
    delete s.pendingBrief;
    if (s.spec?.brief) {
      const { brief: _b, ...kept } = s.spec;
      s.spec = kept;
      this.persist(s);
    }
    return JSON.stringify({ ...prompt, text });
  }

  /** Watches a conversation's output for a failed turn that is a spent limit. */
  private watchLimit(s: Live, data: string): void {
    const text = (s.lineBuf ?? '') + data;
    const lines = text.split('\n');
    s.lineBuf = lines.pop() ?? '';
    if (s.lineBuf.length > 64 * 1024) s.lineBuf = '';
    for (const line of lines) {
      if (line.includes('"k":"tasks"')) {
        this.watchTasks(s, line);
        continue;
      }
      if (s.info.chat && (line.includes('"k":"tool') || line.includes('"k":"turn"'))) {
        this.shipWatch.onLine(s, line);
      }
      if (line.includes('"k":"context"')) {
        this.watchContext(s, line);
        continue;
      }
      if (line.includes('"k":"turn"') && !line.includes('"failed"')) {
        queueMicrotask(() => this.estimateContext(s));
      }
      if (!line.includes('"turn"') || !line.includes('"failed"')) continue;
      let e: { k?: string; outcome?: string; message?: string };
      try {
        e = JSON.parse(line) as typeof e;
      } catch {
        continue;
      }
      if (e.k !== 'turn' || e.outcome !== 'failed') continue;
      const hit = classifyLimit(e.message);
      if (hit) queueMicrotask(() => this.onLimit(s, hit.resetsAt, e.message));
    }
  }

  /** A context event: the session row keeps the latest fill, for the chat list. */
  private watchContext(s: Live, line: string): void {
    let e: ConversationEvent;
    try {
      e = JSON.parse(line) as ConversationEvent;
    } catch {
      return;
    }
    if (e.k !== 'context' || e.window <= 0) return;
    if (!e.estimated) s.contextReported = true;
    const next = { used: e.used, window: e.window, estimated: e.estimated };
    if (JSON.stringify(s.info.context ?? null) === JSON.stringify(next)) return;
    this.setState(s, { context: next });
  }

  /**
   * After a turn of an engine that reports no tokens (Cursor, Antigravity; Codex while its log has none), the fill is
   * estimated from the conversation's text and written to the document like a reported one.
   */
  private estimateContext(s: Live): void {
    if (!s.spec || s.contextReported || s.info.kind === 'claude') return;
    if (!isConversationKind(s.info.kind)) return;
    const events = parseEventLines(s.ring.since(0).data);
    const used = estimateContextTokens(events);
    const window = contextWindowFor(s.info.kind, s.spec.model);
    this.record(s, eventLine(contextEvent(used, window, true), this.now()));
    this.setState(s, { context: { used, window, estimated: true } });
  }

  /** A task checklist event: the session row keeps its counts until the next list replaces them. */
  private watchTasks(s: Live, line: string): void {
    let e: ConversationEvent;
    try {
      e = JSON.parse(line) as ConversationEvent;
    } catch {
      return;
    }
    if (e.k !== 'tasks') return;
    const tasks = summarizeTasks(e.items);
    const was = s.info.tasks;
    if (JSON.stringify(was ?? null) === JSON.stringify(tasks)) return;
    if (tasks) {
      this.setState(s, { tasks });
    } else {
      const { tasks: _gone, ...rest } = s.info;
      s.info = rest;
      this.setState(s, {});
    }
  }

  private ref(step: SessionLadderStep): SessionAgentRef {
    return { kind: step.kind, ...(step.account ? { id: step.account.id } : {}), label: step.label };
  }

  /** The account answering hit its limit: note it, then hand over (auto), ask, or stop (off). */
  private onLimit(s: Live, resetsAt: number | undefined, message: string | undefined): void {
    const plan = s.plan ?? this.reviveAccounts(s);
    if (!plan || !s.spec) return;
    const cur = plan.current;
    (s.spent ??= new Set()).add(rungKey(cur));
    const limits = [
      ...(s.info.limits ?? []),
      { id: rungKey(cur), at: this.now(), ...(resetsAt ? { resetsAt } : {}) },
    ].slice(-20);
    this.setState(s, { limits });
    // Ask mode names the next rung too: the limit line offers it as a button.
    const next = plan.autoSwitch === 'off' ? null : nextRung(plan, s.spent);
    this.record(
      s,
      eventLine(
        {
          k: 'limit',
          from: this.ref(cur),
          ...(resetsAt ? { resetsAt } : {}),
          next: next ? this.ref(next) : null,
          mode: plan.autoSwitch,
          ...(message ? { message: message.slice(0, 300) } : {}),
        },
        this.now(),
      ),
    );
    if (!next || plan.autoSwitch !== 'auto') return;
    const ladder = plan.ladder.filter((r) => rungKey(r) !== rungKey(next));
    this.applySwitch(
      s,
      { to: next, plan: { ...plan, current: next, ladder }, when: 'now' },
      'limit',
      resetsAt,
    );
  }

  /** The account plan to restart with: the live one (with keys), else the one kept on disk (no keys). */
  private reviveAccounts(s: Live): SessionAccountPlan | undefined {
    const plan = s.plan ?? s.spec?.accounts;
    if (plan?.current.account?.method === 'apiKey' && !plan.current.account.key) {
      throw new CockpitHostError(
        'session_exited',
        'This session ran on an API-key account, whose key is not kept on disk. Switch it to another account to continue.',
        409,
      );
    }
    return plan;
  }

  /** Moves an agent session to another account or agent (the user's pick, or the ladder after a limit). */
  switchAgent(id: string, req: SessionSwitchRequest): CockpitSession {
    const s = this.live(id);
    if (!s.spec || s.ended || !isConversationKind(s.info.kind)) {
      throw new CockpitHostError('validation', 'Only a kept agent session can change agent.', 422);
    }
    if (s.proc && s.info.state === 'running' && req.when === 'after_turn') {
      s.pendingSwitch = req;
      return s.info;
    }
    this.applySwitch(s, req, 'manual');
    return s.info;
  }

  private applySwitch(
    s: Live,
    req: SessionSwitchRequest,
    reason: 'limit' | 'manual',
    resetsAt?: number,
  ): void {
    const spec = s.spec;
    if (!spec || s.ended) return;
    const fromKind = spec.kind;
    const from = s.plan?.current ?? spec.accounts?.current ?? { kind: fromKind, label: fromKind };
    const to = req.to;
    const sameKind = to.kind === fromKind;
    // The old process goes; its exit is ignored (`s.proc !== proc`).
    const old = s.proc;
    s.proc = null;
    if (old) stopProcess(old, () => false);
    const resumed = sameKind && carryTranscript(to.kind, from.account, to.account, spec.resumeId);
    const brief = resumed ? undefined : handoffBrief(s.ring.since(0).data, from.label, reason);
    // A new agent keeps nothing of the old one's model or resume id; the same agent keeps both.
    const {
      resumeId: _r,
      model: _m,
      execModel: _e,
      execEffort: _x,
      execSwitch: _w,
      ...rest
    } = spec;
    s.spec = {
      ...(sameKind ? spec : rest),
      kind: to.kind,
      ...(resumed ? {} : { resumeId: undefined }),
      accounts: planWithoutKeys(req.plan),
    };
    if (!resumed) delete s.spec.resumeId;
    s.plan = req.plan;
    if (brief) s.pendingBrief = brief;
    const { restorable: _gone, ...info } = s.info;
    s.info = {
      ...info,
      kind: to.kind,
      state: 'idle',
      waiting: false,
      exitCode: null,
      restorable: true,
      ...(to.account ? { account: { id: to.account.id, label: to.label } } : {}),
    };
    if (!to.account) delete s.info.account;
    this.record(
      s,
      eventLine(
        {
          k: 'handoff',
          from: this.ref(from),
          to: this.ref(to),
          reason,
          ...(resetsAt ? { resetsAt } : {}),
          ...(brief ? { brief } : {}),
          resumed,
        },
        this.now(),
      ),
    );
    this.persist(s);
    this.emit(s, { t: 'state', session: s.info });
    this.log.info(
      { id: s.info.id, from: rungKey(from), to: rungKey(to), reason },
      'cockpit session switched',
    );
    // After a limit the work goes on at once: the new agent gets the message that failed.
    if (reason === 'limit' && s.lastPrompt) {
      const prompt = s.lastPrompt;
      try {
        this.input(s.info.id, JSON.stringify({ type: 'prompt', text: prompt }));
      } catch (e) {
        this.record(
          s,
          `${JSON.stringify({ k: 'notice', level: 'error', text: `Could not start ${to.label}: ${(e as Error).message}` })}\n`,
        );
      }
    }
  }

  /**
   * An answer to an ask a restart left open: its card closes and the answer goes to the resumed agent as a message
   * (the new process never asked it). A plain message instead moves on from every such ask. Null: send `data` as is.
   */
  private settleStale(s: Live, data: string): string[] | null {
    const open = s.staleAsks;
    if (!open?.size) return null;
    let cmd: ConversationCommand | null = null;
    try {
      const parsed = ConversationCommandSchema.safeParse(JSON.parse(data));
      if (parsed.success) cmd = parsed.data;
    } catch {
      return null;
    }
    const done = (
      id: string,
      outcome: Extract<ConversationEvent, { k: 'ask_done' }>['outcome'],
      answers?: Record<string, string>,
    ) =>
      this.record(
        s,
        eventLine({ k: 'ask_done', id, outcome, ...(answers ? { answers } : {}) }, this.now()),
      );
    if (cmd?.type === 'answer') {
      const ask = open.get(cmd.id);
      if (!ask) return null;
      open.delete(cmd.id);
      const reply = staleReply(ask, cmd);
      done(cmd.id, reply.outcome, reply.outcome === 'answered' ? cmd.answers : undefined);
      return reply.commands.map((c) => JSON.stringify(c));
    }
    if (cmd?.type === 'prompt') {
      // A Relay question card stays open across other messages, as it does before a restart.
      for (const [id, ask] of open) {
        if (ask.tool === BLOCK_QUESTIONS_TOOL) continue;
        done(id, 'cancelled');
        open.delete(id);
      }
    }
    return null;
  }

  // ── prompt versions: edit a prompt, switch between its versions (`promptBranches.ts`)

  /** The session's whole log as events: the copy on disk for a kept session (the ring may have dropped its start). */
  private eventsOf(s: Live): ConversationEvent[] {
    const kept = s.spec && !s.ended && this.store ? this.store.readEvents(s.info.id) : '';
    return parseEventLines(kept || s.ring.since(0).data);
  }

  private branchable(s: Live): PersistedSpec {
    if (!s.spec || s.ended || !isConversationKind(s.info.kind)) {
      throw new CockpitHostError(
        'validation',
        'Only a kept agent chat can edit its messages.',
        422,
      );
    }
    return s.spec;
  }

  /** The checkpoint a files choice goes back to: before the prompt at `turn`, else how the version shown was left. */
  private filesTarget(tree: BranchTree, turn: number | undefined): TurnCheckpoint | null {
    if (turn === undefined) return tree.tail.end;
    const t = turnAt(tree, turn);
    return t ? t.versions[t.active]!.start : null;
  }

  /** How the working copy compares with the point an edit (or the first message after a switch) goes back to. */
  async branchCheck(id: string, req: SessionBranchCheck): Promise<BranchFilesCheck> {
    const s = this.live(id);
    const spec = this.branchable(s);
    const tree = buildBranches(this.eventsOf(s));
    if (req.turn !== undefined && !turnAt(tree, req.turn)) {
      throw new CockpitHostError('validation', 'That message is not in this conversation.', 422);
    }
    const none: BranchFilesCheck = {
      available: false,
      dirty: false,
      dropped: 0,
      restored: 0,
      pushed: false,
      canReset: false,
      branch: null,
    };
    // A chat's folder is not a workspace: it has no checkpoints.
    if (s.info.chat) return none;
    return checkFiles(spec.cwd, spec.wsId, this.filesTarget(tree, req.turn)).catch(() => none);
  }

  /**
   * An edit of a prompt (its new text follows as a normal message), a switch to another version of it, or only the files
   * of the version shown. A running turn stops first. Claude forks its own session at the prompt; the other agents start
   * a fresh thread told about the conversation before it. Each version keeps its thread, so a switch continues it.
   */
  async branch(id: string, req: SessionBranchRequest): Promise<CockpitSession> {
    const s = this.live(id);
    const spec = this.branchable(s);
    const workspace = !s.info.chat;
    const tree = buildBranches(this.eventsOf(s));
    if (req.op === 'files') {
      if (req.files !== 'keep' && workspace)
        await applyFiles(spec.cwd, spec.wsId, tree.tail.end, req.files);
      return s.info;
    }
    const t = turnAt(tree, req.turn);
    if (!t)
      throw new CockpitHostError('validation', 'That message is not in this conversation.', 422);
    if (req.op === 'switch') {
      if (req.version > t.versions.length)
        throw new CockpitHostError('validation', 'That version does not exist.', 422);
      if (req.version === t.active + 1) return s.info;
    }
    if (req.op === 'edit' && req.files !== 'keep' && !workspace) {
      throw new CockpitHostError('validation', 'A chat has no workspace files to bring back.', 422);
    }
    this.stopForBranch(s);
    // How the version shown leaves the files, so switching back to it can bring them back.
    if (workspace) {
      try {
        const n = await checkpoint(spec.cwd, spec.wsId);
        const head = await headOf(spec.cwd);
        this.record(s, eventLine({ k: 'checkpoint', n, head, end: true }, this.now()));
      } catch (e) {
        this.log.warn({ id, err: (e as Error).message }, 'checkpoint before a prompt edit failed');
      }
    }
    if (req.op === 'edit') {
      if (req.files !== 'keep') {
        await applyFiles(spec.cwd, spec.wsId, t.versions[t.active]!.start, req.files);
      }
      const ctx = contextBefore(tree, req.turn);
      // Logs from before thread events: the session's one resume id is the thread.
      const thread =
        ctx.thread ??
        (!tree.threads && spec.resumeId ? { kind: spec.kind, id: spec.resumeId } : null);
      const { resumeId: _r, forkAt: _f, brief: _b, ...rest } = spec;
      if (spec.kind === 'claude' && thread?.kind === 'claude' && ctx.msg) {
        s.spec = { ...rest, resumeId: thread.id, forkAt: ctx.msg };
      } else {
        const brief = ctx.events.some((e) => e.k === 'user') ? editBrief(ctx.events) : undefined;
        s.spec = { ...rest, ...(brief ? { brief } : {}) };
        if (brief) s.pendingBrief = brief;
      }
      const version = t.versions.length + 1;
      this.record(s, eventLine({ k: 'branch', turn: req.turn, version, of: version }, this.now()));
    } else {
      this.record(
        s,
        eventLine(
          { k: 'branch', turn: req.turn, version: req.version, of: t.versions.length },
          this.now(),
        ),
      );
      // The version now shown goes on in its own thread; one never reported starts fresh, told what came before.
      const after = buildBranches(this.eventsOf(s));
      const thread = pathThread(after);
      const { resumeId: _r, forkAt: _f, brief: _b, ...rest } = spec;
      if (thread && thread.kind === spec.kind) {
        s.spec = { ...rest, resumeId: thread.id };
      } else {
        const events = activePath(after).events;
        const brief = events.some((e) => e.k === 'user') ? editBrief(events) : undefined;
        s.spec = { ...rest, ...(brief ? { brief } : {}) };
        if (brief) s.pendingBrief = brief;
      }
    }
    this.persist(s);
    this.emit(s, { t: 'state', session: s.info });
    this.log.info({ id, op: req.op, turn: req.turn }, 'cockpit prompt version');
    return s.info;
  }

  /** The agent stops for a version change: its turn ends as stopped, open asks close, the next message starts it again. */
  private stopForBranch(s: Live): void {
    const old = s.proc;
    const running = s.info.state === 'running';
    s.proc = null;
    if (old) stopProcess(old, () => false);
    if (running && old) this.record(s, eventLine({ k: 'turn', outcome: 'stopped' }, this.now()));
    for (const askId of openAsks(s.ring.since(0).data).keys()) {
      this.record(s, eventLine({ k: 'ask_done', id: askId, outcome: 'cancelled' }, this.now()));
    }
    s.staleAsks?.clear();
    delete s.pendingBrief;
    delete s.pendingSwitch;
    const { restorable: _r, ...info } = s.info;
    s.info = {
      ...info,
      state: 'idle',
      waiting: false,
      exitCode: null,
      restorable: true,
    };
  }

  resize(id: string, cols: number, rows: number): void {
    const s = this.live(id);
    s.proc?.resize?.(cols, rows);
    s.info = { ...s.info, cols, rows };
  }

  /** The user ends the session: its process stops and nothing of it is kept. */
  kill(id: string): void {
    const s = this.live(id);
    if (s.spec && !s.ended) {
      s.ended = true;
      this.store?.remove(id);
      if (s.info.restorable) s.info = { ...s.info, restorable: false };
    }
    // A chat is deleted at once: it leaves the list now, its process stops behind it (its exit is not watched).
    if (!s.proc || s.info.chat) {
      const proc = s.proc;
      s.proc = null;
      if (proc) stopProcess(proc, () => false);
      this.emit(s, { t: 'exit', exitCode: s.info.exitCode });
      this.sessions.delete(id);
      return;
    }
    const proc = s.proc;
    stopProcess(proc, () => s.proc === proc);
  }

  /** Replay from `since`, then live events until `detach`. */
  attach(id: string, since: number, listener: (e: SessionEvent) => void): () => void {
    const s = this.live(id);
    let r = s.ring.since(since);
    // The ring dropped its start, but a kept session has every event on disk.
    if (r.reset && s.spec && !s.ended && this.store) {
      const all = this.store.readEvents(id);
      if (all.length === s.ring.end) {
        r = { data: all.slice(since), reset: false, from: since };
      }
    }
    if (r.reset) listener({ t: 'reset', offset: r.from });
    if (r.data) listener({ t: 'data', data: r.data, offset: r.from });
    listener({ t: 'state', session: s.info });
    if (s.info.state === 'exited' && !s.info.restorable)
      listener({ t: 'exit', exitCode: s.info.exitCode });
    s.listeners.add(listener);
    return () => s.listeners.delete(listener);
  }

  /** The host shuts down: processes stop, kept sessions stay on disk. */
  close(): void {
    clearInterval(this.timer);
    for (const s of this.sessions.values()) {
      const proc = s.proc;
      if (proc) stopProcess(proc, () => s.proc === proc);
    }
  }
}

// ───────────────────────────── flutter devices ─────────────────────────────

const flutterCmd = (cwd: string): { file: string; pre: string[] } =>
  existsSync(join(cwd, '.fvmrc')) || existsSync(join(cwd, '.fvm'))
    ? { file: 'fvm', pre: ['flutter'] }
    : { file: 'flutter', pre: [] };

function run(cwd: string, file: string, args: string[], timeoutMs = 90_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const l = launchSpec(file, args);
    execFile(
      l.file,
      l.args,
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
        env: sessionEnv(),
        windowsVerbatimArguments: l.windowsVerbatimArguments,
        windowsHide: true,
      },
      (err, out) =>
        err
          ? reject(new CockpitHostError('flutter_failed', `${file} ${args.join(' ')} failed`))
          : resolve(out),
    );
  });
}

/** `flutter devices --machine` JSON → devices. Pure; exported for tests. */
export function parseDevices(json: string): FlutterDevice[] {
  const start = json.indexOf('[');
  const raw = JSON.parse(start >= 0 ? json.slice(start) : json) as {
    id?: unknown;
    name?: unknown;
    targetPlatform?: unknown;
    emulator?: unknown;
  }[];
  return raw
    .filter((d) => typeof d.id === 'string')
    .map((d) => ({
      id: d.id as string,
      name: typeof d.name === 'string' ? d.name : (d.id as string),
      platform: typeof d.targetPlatform === 'string' ? d.targetPlatform : 'unknown',
      emulator: d.emulator === true,
      source: 'device' as const,
    }));
}

/** `flutter emulators` (text: `id • name • manufacturer • platform`) → bootable emulators. Pure. */
export function parseEmulators(text: string): FlutterDevice[] {
  const out: FlutterDevice[] = [];
  for (const line of text.split('\n')) {
    const parts = line.split('•').map((s) => s.trim());
    if (parts.length < 4 || !parts[0] || parts[0].toLowerCase() === 'id') continue;
    if (!/^[A-Za-z0-9._:-]{1,120}$/.test(parts[0])) continue;
    out.push({
      id: parts[0],
      name: parts[1] || parts[0],
      platform: parts[3] || 'android',
      emulator: true,
      source: 'emulator',
    });
  }
  return out;
}

export async function flutterDevices(cwd: string): Promise<FlutterDevice[]> {
  const f = flutterCmd(cwd);
  const [devices, emulators] = await Promise.all([
    run(cwd, f.file, [...f.pre, 'devices', '--machine'])
      .then(parseDevices)
      .catch(() => [] as FlutterDevice[]),
    run(cwd, f.file, [...f.pre, 'emulators'])
      .then(parseEmulators)
      .catch(() => [] as FlutterDevice[]),
  ]);
  const running = new Set(devices.map((d) => d.name));
  return [...devices, ...emulators.filter((e) => !running.has(e.name))];
}

export function launchEmulator(cwd: string, emulatorId: string): void {
  if (!/^[A-Za-z0-9._:-]{1,120}$/.test(emulatorId)) {
    throw new CockpitHostError('validation', 'invalid emulator id', 422);
  }
  const f = flutterCmd(cwd);
  const l = launchSpec(f.file, [...f.pre, 'emulators', '--launch', emulatorId]);
  const child = spawn(l.file, l.args, {
    windowsVerbatimArguments: l.windowsVerbatimArguments,
    cwd,
    env: sessionEnv(),
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
  });
  child.on('error', () => undefined);
  child.unref();
}
