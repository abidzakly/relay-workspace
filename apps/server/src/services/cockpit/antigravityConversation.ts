import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import {
  ConversationCommandSchema,
  type ConversationCommand,
  type ConversationEvent,
  type ConversationMode,
  relayShipInstruction,
  relayActionsInstruction,
  relayCalloutsInstruction,
  relayTasksInstruction,
  parseRelayTasks,
} from '@relay/shared';
import { eventLine } from './eventLine';
import { refusedTarget } from './readOnlyTools';
import type { NodePtyProcess } from '../ptyBackend';
import { launchSpec, stopTree } from '../../util/platform';
import { isModelUnavailable, modelUnavailableReason } from '../ai/modelFallback';
import { toolSummary, type ConversationStatus } from './claudeConversation';
import { CockpitHostError } from './host';
import { discussNote } from './discuss';
import { BlockQuestions } from './blockQuestions';
import { BlockTasks } from './blockTasks';

/**
 * An Antigravity (`agy`) session as a document, like `CursorConversation`: every turn is one headless run that
 * continues the same conversation (`--conversation <id>`), with the prompt as one stream-json message on stdin. Its
 * `step_update` events are reduced to `ConversationEvent` lines, so attach, replay and the host agent need no changes.
 *
 * Approval: `--mode plan` alone does not stop agy from writing, so a plan turn also gets a per-run `--settings` deny
 * list (`write_file(*)`, `command(*)`; measured: both fail with "Matches user-configured deny rule"). The turn's answer
 * is the plan the user approves or revises. After approval the turns run in `accept-edits` with the commands the user
 * allowed (`EXEC_COMMANDS`); any other command is soft-denied by agy (headless cannot ask) and shows as a failed tool.
 * `--settings` is "never saved": the user's own agy settings are untouched.
 */

const TOOL_OUTPUT_MAX = 1_500;
const TEXT_MAX = 100_000;
const STDERR_MAX = 2_000;
/** Text deltas are batched this long: one event per token would flood the ring buffer. */
const DELTA_FLUSH_MS = 120;

/** Commands an approved session may run without asking: version control and the usual build tools. */
export const EXEC_COMMANDS = ['git', 'pnpm', 'npm', 'flutter', 'dart'];

/** Per-run permissions of a plan turn: reads only. */
export const PLAN_SETTINGS = { permissions: { deny: ['write_file(*)', 'command(*)'] } };

/** Per-run permissions after approval: edits (accept-edits mode) and the allowed commands. */
export const EXEC_SETTINGS = {
  permissions: { allow: EXEC_COMMANDS.map((c) => `command(${c})`) },
};

type Json = Record<string, unknown>;
const rec = (v: unknown): Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {};
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** agy's tool names under the names the document already knows (`toolSummary`). Null = not shown. */
const TOOL_NAMES: Record<string, string | null> = {
  read_file: 'Read',
  view_file: 'Read',
  edit_file: 'Edit',
  replace_file_content: 'Edit',
  multi_replace_file_content: 'Edit',
  write_file: 'Write',
  write_to_file: 'Write',
  run_command: 'Bash',
  list_dir: 'List',
  grep_search: 'Grep',
  find_by_name: 'Glob',
  read_url: 'WebFetch',
  read_url_content: 'WebFetch',
  search_web: 'WebSearch',
  call_mcp_tool: 'MCP',
  // Bookkeeping: the agent's own step list and questions about permissions.
  update_steps: null,
  ask_permission: null,
  ask_custom_permission: null,
};

/** One agy tool step as `{name, summary}` for the document, or null when it is not shown. Pure; exported for tests. */
/** agy's tool parameters under the names `toolSummary` reads. */
function agyInput(info: Json): Json {
  const p = rec(info.parameters);
  return {
    path: p.Path ?? p.AbsolutePath ?? p.TargetFile ?? p.DirectoryPath ?? p.SearchPath,
    command: p.CommandLine ?? p.Command,
    pattern: p.Pattern ?? p.Query ?? p.SearchPattern,
    url: p.Url ?? p.URL,
    query: p.Query,
  };
}

export function antigravityTool(
  info: Json,
  toolName: string | null,
  cwd: string,
): { name: string; summary: string } | null {
  const raw = str(info.name) ?? toolName;
  if (!raw) return null;
  const mapped = raw in TOOL_NAMES ? TOOL_NAMES[raw] : raw.startsWith('mcp') ? 'MCP' : raw;
  if (mapped === null || mapped === undefined) return null;
  const p = rec(info.parameters);
  const input = agyInput(info);
  switch (mapped) {
    case 'List':
      return { name: mapped, summary: `Listed ${str(input.path) ?? 'a folder'}` };
    case 'MCP': {
      const tool = [str(p.ServerName), str(p.ToolName)].filter(Boolean).join('/');
      return { name: mapped, summary: `Used ${tool || raw}` };
    }
    default:
      return { name: mapped, summary: toolSummary(mapped, input, cwd) };
  }
}

export interface AntigravityConversationOptions {
  file: string;
  /** Per-turn arguments besides the stream formats, mode, settings and conversation, e.g. `--model x`. */
  args: string[];
  cwd: string;
  env: Record<string, string>;
  model?: string;
  /** `plan` (default): the first turns plan, nothing is edited until a plan is approved. */
  startMode?: ConversationMode;
  /**
   * Fixed per-run settings for every turn, replacing the plan/exec ones: an AI device test (MCP bench tools only,
   * no writes, no shell) has no plan to approve.
   */
  fixedSettings?: Json;
  /** Relay's tools (Figma, meetings, Notion…) for this session: rules added to every turn's permissions. */
  toolPermissions?: { allow: string[]; deny: string[] };
  /** A conversation to continue (`--conversation`), e.g. after the host restarted. */
  resumeId?: string;
  /** Tests inject a fake child. */
  spawnChild?: (
    file: string,
    args: string[],
    o: { cwd: string; env: Record<string, string> },
  ) => ChildProcessWithoutNullStreams;
}

export class AntigravityConversation implements NodePtyProcess {
  private readonly o: AntigravityConversationOptions;
  private child: ChildProcessWithoutNullStreams | null = null;
  private dataListener: ((data: string) => void) | null = null;
  private exitListener: ((e: { exitCode: number }) => void) | null = null;
  private statusListener: ((s: ConversationStatus) => void) | null = null;
  private backlog: string[] = [];
  private mode: ConversationMode;
  private conversationId: string | null = null;
  private resumeListener: ((id: string) => void) | null = null;
  private modeListener: ((m: ConversationMode) => void) | null = null;
  /** Prompts sent while a turn runs; they run in order. */
  private readonly queue: { text: string; mode: ConversationMode }[] = [];
  private turnEnded = false;
  private exited = false;
  /** The plan waiting for the user, by ask id. */
  private pendingPlan: string | null = null;
  /** Cards from the agent's ` ```relay-questions ` blocks. */
  private readonly questions = new BlockQuestions('antigravity', (e) => this.emit(e));
  /** The task checklist, from ` ```relay-tasks ` blocks. */
  private readonly tasks = new BlockTasks((e) => this.emit(e));
  private plans = 0;
  // Per turn:
  private turnMode: ConversationMode = 'plan';
  private delta = '';
  private deltaTimer: NodeJS.Timeout | null = null;
  /** Tool steps shown and not finished yet, by step index. */
  private readonly shownTools = new Set<string>();
  private gotResult = false;
  private stopped = false;
  private stderr = '';
  /** Per-turn args; the model in them is dropped (agy's default) when agy refuses it. */
  private readonly args: string[];
  /** The running turn, so a turn refused for its model can run again on the default. */
  private turn: { text: string; mode: ConversationMode } | null = null;

  constructor(o: AntigravityConversationOptions) {
    this.o = o;
    this.args = [...o.args];
    this.mode = o.startMode ?? 'plan';
    this.conversationId = o.resumeId ?? null;
    if (o.model) this.emit({ k: 'model', model: o.model });
    this.emit({ k: 'mode', mode: this.mode });
  }

  /** The running turn's process, else this server's: a session with no turn in flight has no process of its own. */
  get pid(): number {
    return this.child?.pid ?? process.pid;
  }

  onData(listener: (data: string) => void): void {
    this.dataListener = listener;
    for (const line of this.backlog) listener(line);
    this.backlog = [];
  }

  onExit(listener: (e: { exitCode: number }) => void): void {
    this.exitListener = listener;
  }

  onStatus(listener: (s: ConversationStatus) => void): void {
    this.statusListener = listener;
  }

  /** The conversation id, once known: what `--conversation` needs after a restart. */
  onResumeId(listener: (id: string) => void): void {
    this.resumeListener = listener;
    if (this.conversationId) listener(this.conversationId);
  }

  /** Every mode change, so a restart resumes in the same mode. */
  onMode(listener: (m: ConversationMode) => void): void {
    this.modeListener = listener;
  }

  /** The session's input: one `ConversationCommand` as JSON. Anything else is ignored. */
  write(data: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    const cmd = ConversationCommandSchema.safeParse(parsed);
    if (cmd.success) this.run(cmd.data);
  }

  /** Ends the session: stops a running turn and reports the exit. */
  kill(): void {
    if (this.exited) return;
    this.queue.length = 0;
    this.stopTurn();
    this.finish(0);
  }

  private emit(e: ConversationEvent): void {
    if (e.k !== 'text_delta') this.flushDelta();
    this.questions.see(e);
    this.tasks.see(e);
    const line = eventLine(e);
    if (this.dataListener) this.dataListener(line);
    else this.backlog.push(line);
  }

  private flushDelta(): void {
    if (this.deltaTimer) {
      clearTimeout(this.deltaTimer);
      this.deltaTimer = null;
    }
    if (!this.delta) return;
    const text = this.delta;
    this.delta = '';
    this.emit({ k: 'text_delta', text });
  }

  private status(): void {
    const needsUser = this.pendingPlan !== null || this.questions.pending;
    const working = this.child !== null || this.queue.length > 0;
    this.statusListener?.({
      working: working && !needsUser,
      waiting: needsUser || (this.turnEnded && !working),
      asking: needsUser,
    });
  }

  private run(cmd: ConversationCommand): void {
    switch (cmd.type) {
      case 'prompt':
        this.emit({ k: 'user', text: cmd.text });
        // A new message while a plan waits is feedback on it.
        if (this.pendingPlan) {
          this.emit({ k: 'ask_done', id: this.pendingPlan, outcome: 'revised' });
          this.pendingPlan = null;
        }
        this.enqueue(cmd.text, this.mode);
        break;
      case 'answer':
        this.answer(cmd);
        break;
      case 'interrupt':
        this.queue.length = 0;
        this.stopTurn();
        break;
      case 'mode':
        this.mode = cmd.mode;
        this.modeListener?.(this.mode);
        this.emit({ k: 'mode', mode: cmd.mode });
        break;
      case 'model':
        this.emit({
          k: 'notice',
          level: 'info',
          text: 'Antigravity keeps the model it started on: start a new session to change it.',
        });
        break;
    }
    this.status();
  }

  private answer(cmd: Extract<ConversationCommand, { type: 'answer' }>): void {
    const reply = this.questions.answer(cmd);
    if (reply !== undefined) {
      if (reply) this.enqueue(reply, this.mode);
      return;
    }
    if (cmd.id !== this.pendingPlan) {
      throw new CockpitHostError(
        'ask_gone',
        'This question is no longer open: it was already answered or the agent moved on.',
        409,
      );
    }
    this.pendingPlan = null;
    if (cmd.allow) {
      this.emit({ k: 'ask_done', id: cmd.id, outcome: 'approved' });
      this.mode = 'acceptEdits';
      this.modeListener?.(this.mode);
      this.emit({ k: 'mode', mode: this.mode });
      this.enqueue('The user approved your plan. Carry it out now.', this.mode);
      return;
    }
    const note = cmd.message?.trim();
    if (!note) {
      this.emit({ k: 'ask_done', id: cmd.id, outcome: 'rejected' });
      return;
    }
    if (cmd.discuss) {
      this.emit({ k: 'ask_done', id: cmd.id, outcome: 'discussed' });
      this.enqueue(discussNote('plan', note), 'plan');
      return;
    }
    this.emit({ k: 'ask_done', id: cmd.id, outcome: 'revised' });
    this.enqueue(`The user wants changes to the plan before approving it:\n\n${note}`, 'plan');
  }

  private enqueue(text: string, mode: ConversationMode): void {
    this.queue.push({ text, mode });
    this.next();
  }

  private next(): void {
    if (this.child || this.exited) return;
    const turn = this.queue.shift();
    if (!turn) return;
    this.startTurn(turn.text, turn.mode);
  }

  private settingsFor(mode: ConversationMode): Json {
    if (this.o.fixedSettings) return this.o.fixedSettings;
    // Chat (`ask`) gets the plan turn's read-only list, without a plan to approve.
    const base: { allow?: string[]; deny?: string[] } =
      mode === 'plan' || mode === 'ask' ? PLAN_SETTINGS.permissions : EXEC_SETTINGS.permissions;
    const extra = this.o.toolPermissions;
    if (!extra) return { permissions: base };
    const allow = [...(base.allow ?? []), ...extra.allow];
    const deny = [...(base.deny ?? []), ...extra.deny];
    return {
      permissions: { ...(allow.length ? { allow } : {}), ...(deny.length ? { deny } : {}) },
    };
  }

  private startTurn(text: string, mode: ConversationMode): void {
    this.turn = { text, mode };
    this.turnMode = mode;
    this.turnEnded = false;
    this.gotResult = false;
    this.stopped = false;
    this.stderr = '';
    this.shownTools.clear();
    const args = [
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--mode',
      mode === 'plan' && !this.o.fixedSettings ? 'plan' : 'accept-edits',
      '--settings',
      JSON.stringify(this.settingsFor(mode)),
      ...this.args,
      ...(this.conversationId ? ['--conversation', this.conversationId] : []),
    ];
    const start =
      this.o.spawnChild ??
      ((file, a, opts) => {
        const l = launchSpec(file, a);
        return spawn(l.file, l.args, {
          ...opts,
          windowsVerbatimArguments: l.windowsVerbatimArguments,
          detached: true,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      });
    let child: ChildProcessWithoutNullStreams;
    try {
      child = start(this.o.file, args, { cwd: this.o.cwd, env: this.o.env });
    } catch (e) {
      this.emit({
        k: 'notice',
        level: 'error',
        text: `Antigravity could not start: ${(e as Error).message}`,
      });
      this.endTurn();
      return;
    }
    this.child = child;
    child.stdin.on('error', () => undefined);
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d: string) => {
      this.stderr = (this.stderr + d).slice(-STDERR_MAX);
    });
    createInterface({ input: child.stdout }).on('line', (l) => {
      if (this.child === child) this.onLine(l);
    });
    child.on('error', (e) => {
      if (this.child !== child) return;
      this.emit({ k: 'notice', level: 'error', text: `Antigravity could not start: ${e.message}` });
    });
    child.on('close', (code) => {
      if (this.child === child) this.onTurnExit(code ?? 0);
    });
    // The standing checklist note rides on the conversation's first prompt; a resumed one already has it.
    const content = this.conversationId
      ? text
      : `${relayTasksInstruction()}\n${relayShipInstruction()}\n${relayActionsInstruction()}\n${relayCalloutsInstruction()}\n\n${text}`;
    child.stdin.end(`${JSON.stringify({ event: 'user', message: { content } })}\n`);
    this.status();
  }

  private stopTurn(): void {
    const child = this.child;
    if (!child?.pid) return;
    this.stopped = true;
    stopTree(child);
  }

  private onLine(line: string): void {
    let e: Json;
    try {
      e = rec(JSON.parse(line));
    } catch {
      return;
    }
    if (!this.conversationId) {
      this.conversationId = str(e.conversation_id) ?? str(rec(e.step_update).conversation_id);
      if (this.conversationId) this.resumeListener?.(this.conversationId);
    }
    switch (e.event) {
      case 'step_update':
        this.onStep(rec(e.step_update));
        break;
      case 'result':
        this.onResult(rec(e.result));
        break;
    }
  }

  private onStep(s: Json): void {
    const state = str(s.state);
    if (s.step_type === 'agent_response') {
      const text = str(s.text_delta);
      if (text) {
        this.delta += text;
        this.deltaTimer ??= setTimeout(() => this.flushDelta(), DELTA_FLUSH_MS);
      }
      if (state === 'DONE') this.flushDelta();
      return;
    }
    if (s.step_type !== 'tool') return;
    const id = `agy-${String(s.step_index ?? '')}`;
    const info = rec(s.tool_info);
    if (state === 'ACTIVE') {
      if (this.shownTools.has(id)) return;
      const t = antigravityTool(info, str(s.tool_name), this.o.cwd);
      if (!t) return;
      this.shownTools.add(id);
      this.emit({ k: 'tool', id, name: t.name, summary: t.summary });
      return;
    }
    if (!this.shownTools.has(id)) return;
    this.shownTools.delete(id);
    const err = rec(info.error);
    const failed = state !== 'DONE' || Object.keys(err).length > 0;
    const output = failed
      ? (str(err.message) ?? 'Failed')
      : (str(info.output) ?? '').replace(/^Created At:.*\nCompleted At:.*\n/, '');
    this.emit({
      k: 'tool_done',
      id,
      ok: !failed,
      ...(output ? { output: output.slice(0, TOOL_OUTPUT_MAX) } : {}),
    });
    // Chat mode: the read-only list stopped an edit or a command.
    if (failed && this.turnMode === 'ask' && !this.o.fixedSettings && /deny rule/i.test(output)) {
      const t = antigravityTool(info, str(s.tool_name), this.o.cwd);
      if (t && ['Edit', 'Write', 'Bash'].includes(t.name))
        this.emit({
          k: 'refused',
          tool: t.name,
          summary: refusedTarget(agyInput(info), this.o.cwd, t.summary),
        });
    }
  }

  /** The model in this session's args, if any. */
  private currentModel(): string | null {
    const at = this.args.indexOf('--model');
    return at >= 0 ? (this.args[at + 1] ?? null) : null;
  }

  /**
   * agy refused the model (retired, unknown id): drop `--model` so agy uses its default, tell the user, and queue the
   * same turn again. Never loops: the default itself is not retried.
   */
  private fallBack(why: string): boolean {
    const from = this.currentModel();
    if (!from || !this.turn || !isModelUnavailable(why)) return false;
    this.args.splice(this.args.indexOf('--model'), 2);
    this.emit({ k: 'model', model: 'default' });
    this.emit({
      k: 'model_fallback',
      engine: 'antigravity',
      from,
      to: 'default',
      reason: modelUnavailableReason(why),
    });
    this.queue.unshift(this.turn);
    return true;
  }

  private onResult(r: Json): void {
    this.gotResult = true;
    const ok = r.status === 'SUCCESS';
    const error = str(r.error) ?? str(rec(r.error).message);
    if (!ok && this.fallBack(error ?? '')) return;
    if (!ok) {
      this.emit({ k: 'turn', outcome: 'failed', ...(error ? { message: error } : {}) });
      return;
    }
    this.emit({ k: 'turn', outcome: 'done' });
    // A turn that asks questions is not a plan.
    if (this.questions.turnDone()) return;
    const plan = str(r.response);
    if (this.turnMode === 'plan' && !this.o.fixedSettings && plan) {
      const id = `antigravity-plan-${++this.plans}`;
      this.pendingPlan = id;
      this.emit({
        k: 'ask',
        id,
        ask: 'plan',
        tool: 'plan',
        summary: 'The plan is ready for your review',
        detail: null,
        plan: parseRelayTasks(plan).rest.slice(0, TEXT_MAX),
        questions: [],
        canRemember: false,
      });
    }
  }

  private onTurnExit(code: number): void {
    if (this.exited) {
      this.child = null;
      return;
    }
    this.flushDelta();
    // Tools still open when the process ended did not finish.
    for (const id of this.shownTools) this.emit({ k: 'tool_done', id, ok: false });
    this.shownTools.clear();
    // Headless agy soft-denies a tool that would need approval: the run goes on and says so on stderr.
    const notice = this.stderr.trim();
    if (notice && /deni|permission|not allowed/i.test(notice)) {
      this.emit({ k: 'notice', level: 'info', text: notice.slice(0, 600) });
    }
    if (this.stopped) {
      this.emit({ k: 'turn', outcome: 'stopped' });
    } else if (!this.gotResult && this.fallBack(this.stderr)) {
      // Queued again on the default model: endTurn starts it.
    } else if (!this.gotResult) {
      const message = this.stderr.trim() || `agy exited with ${code}`;
      this.emit({ k: 'turn', outcome: 'failed', message });
    }
    this.endTurn();
  }

  private endTurn(): void {
    this.child = null;
    this.turnEnded = true;
    if (this.exited) return;
    this.next();
    this.status();
  }

  private finish(code: number): void {
    if (this.exited) return;
    this.exited = true;
    this.flushDelta();
    if (this.pendingPlan) {
      this.emit({ k: 'ask_done', id: this.pendingPlan, outcome: 'cancelled' });
      this.pendingPlan = null;
    }
    this.exitListener?.({ exitCode: code });
  }
}
