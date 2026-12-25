import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { relative } from 'node:path';
import { createInterface } from 'node:readline';
import {
  ConversationCommandSchema,
  type ConversationCommand,
  type ConversationEvent,
  type ConversationMode,
} from '@relay/shared';
import { eventLine } from './eventLine';
import type { NodePtyProcess } from '../ptyBackend';
import { launchSpec, stopTree } from '../../util/platform';
import { isModelUnavailable, modelUnavailableReason } from '../ai/modelFallback';
import { isBenignExit } from './benignExit';
import { CockpitHostError } from './host';
import { discussNote } from './discuss';
import { isReadOnlyTool, REFUSED_MESSAGE, refusedTarget } from './readOnlyTools';
import { ClaudeTasks } from './claudeTasks';
import {
  claudeContextTokens,
  claudeResultWindow,
  contextEvent,
  contextWindowFor,
} from './contextWindow';

/**
 * A Claude session as a document instead of a terminal: `claude -p` speaking stream-json over stdio, the same control
 * protocol the Agent SDK uses. Its output is reduced to `ConversationEvent` lines, which travel the session stream
 * like terminal output does, so attach, replay and the host agent need no changes. In plan mode every tool the CLI's
 * own rules do not already allow waits for an answer from the user. Once a plan is approved, tool permissions are always
 * allowed; a question from the agent still waits.
 */

const TOOL_OUTPUT_MAX = 1_500;
const TEXT_MAX = 100_000;
const STDERR_MAX = 2_000;

/** Tools the document does not list: bookkeeping, or shown as a question or plan instead. */
const HIDDEN_TOOLS = new Set([
  'ToolSearch',
  'TodoWrite',
  'TaskCreate',
  'TaskUpdate',
  'TaskList',
  'TaskGet',
  'ExitPlanMode',
  'AskUserQuestion',
]);

type Json = Record<string, unknown>;
const rec = (v: unknown): Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {};
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** A plain-language line for one tool call. Pure; exported for tests. */
export function toolSummary(name: string, input: Json, cwd: string): string {
  const path = str(input.file_path) ?? str(input.notebook_path) ?? str(input.path);
  const shown = path ? (path.startsWith(cwd) ? relative(cwd, path) || path : path) : null;
  switch (name) {
    case 'Read':
      return `Read ${shown ?? 'a file'}`;
    case 'Edit':
    case 'NotebookEdit':
      return `Edited ${shown ?? 'a file'}`;
    case 'Write':
      return `Wrote ${shown ?? 'a file'}`;
    case 'Bash':
      return str(input.description) ?? `Ran ${str(input.command) ?? 'a command'}`;
    case 'Grep':
    case 'Glob':
      return `Searched for ${str(input.pattern) ?? 'files'}`;
    case 'WebFetch':
      return `Opened ${str(input.url) ?? 'a page'}`;
    case 'WebSearch':
      return `Searched the web for ${str(input.query) ?? 'something'}`;
    case 'Task':
    case 'Agent':
      return str(input.description) ?? 'Ran a subagent';
    default:
      return name;
  }
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((c) => str(rec(c).text) ?? '')
    .filter(Boolean)
    .join('\n');
}

function questionsOf(input: Json): Extract<ConversationEvent, { k: 'ask' }>['questions'] {
  if (!Array.isArray(input.questions)) return [];
  return input.questions.map((raw) => {
    const q = rec(raw);
    const options = Array.isArray(q.options) ? q.options : [];
    return {
      question: str(q.question) ?? '',
      multiSelect: q.multiSelect === true,
      options: options.map((o) => {
        const label = str(rec(o).label) ?? '';
        return {
          label,
          description: str(rec(o).description),
          // The tool's convention for the suggested answer; "Accept all recommended" picks it.
          ...(/\((?:recommended|rekomendasi)\)\s*$/i.test(label) ? { recommended: true } : {}),
        };
      }),
    };
  });
}

/** One `can_use_tool` request as the document shows it. Pure; exported for tests. */
export function askEvent(id: string, r: Json, cwd: string): ConversationEvent {
  const tool = str(r.tool_name) ?? 'tool';
  const input = rec(r.input);
  const suggestions = Array.isArray(r.permission_suggestions) ? r.permission_suggestions : [];
  if (tool === 'ExitPlanMode') {
    return {
      k: 'ask',
      id,
      ask: 'plan',
      tool,
      summary: 'The plan is ready for your review',
      detail: null,
      plan: (str(input.plan) ?? '').slice(0, TEXT_MAX),
      questions: [],
      canRemember: false,
    };
  }
  if (tool === 'AskUserQuestion') {
    return {
      k: 'ask',
      id,
      ask: 'question',
      tool,
      summary: 'The agent has a question',
      detail: null,
      plan: null,
      questions: questionsOf(input),
      canRemember: false,
    };
  }
  return {
    k: 'ask',
    id,
    ask: 'permission',
    tool,
    summary: str(r.description) ?? str(r.title) ?? toolSummary(tool, input, cwd),
    detail:
      str(input.command) ?? str(input.file_path) ?? str(input.url) ?? str(r.blocked_path) ?? null,
    plan: null,
    questions: [],
    canRemember: suggestions.length > 0,
  };
}

/**
 * The CLI's permission mode for a Relay mode. Chat (`ask`) runs in the CLI's `default`: reads pass on their own, and
 * every other tool comes to `onControlRequest`, which allows what only looks and refuses the rest.
 */
export const claudeCliMode = (m: ConversationMode): string => (m === 'ask' ? 'default' : m);

/**
 * The PreToolUse hook Relay registers (`initialize`): Chat mode checks every tool call there, before the CLI's own
 * permission rules, so a command the user allowlisted in their Claude settings is refused too. Other modes answer `{}`
 * and the CLI goes on as usual.
 */
const ASK_GUARD = 'relay_ask_guard';

/** How long Claude gets to end a turn after Stop before its CLI is stopped. */
const STOP_TIMEOUT_MS = 5_000;

export interface ConversationStatus {
  /** A turn is in flight and no decision is pending. */
  working: boolean;
  /** The user is needed: a decision is pending, or a turn just ended. */
  waiting: boolean;
  /** Waiting on a decision (a question, a permission, a plan), not just a finished turn. */
  asking: boolean;
}

export interface ClaudeConversationOptions {
  file: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  /** The model the session starts on, reported to the picker. */
  model?: string;
  /** When a plan is approved the session switches to this model (and effort): plan big, execute cheaper. */
  execModel?: string;
  execEffort?: string;
  /** `ask` (default): the user picks at Approve. `auto`: switch silently. */
  execSwitch?: 'ask' | 'auto';
  /** `allow`: permission asks are allowed while planning too, not only after an approved plan. */
  planPermissions?: 'ask' | 'allow';
  /** The mode the CLI was started in (`--permission-mode`). Default `plan`. */
  startMode?: ConversationMode;
  /** Tests inject a fake child. */
  spawnChild?: (
    file: string,
    args: string[],
    o: { cwd: string; env: Record<string, string> },
  ) => ChildProcessWithoutNullStreams;
}

interface PendingAsk {
  input: Json;
  suggestions: unknown[];
  ask: 'plan' | 'question' | 'permission';
}

/** Where a refused model falls back to: the CLI's own default for this login. */
const FALLBACK_MODEL = 'default';

export class ClaudeConversation implements NodePtyProcess {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly cwd: string;
  private readonly execModel: string | undefined;
  private readonly execEffort: string | undefined;
  private readonly execSwitch: 'ask' | 'auto';
  private readonly planPermissions: 'ask' | 'allow';
  private dataListener: ((data: string) => void) | null = null;
  private exitListener: ((e: { exitCode: number }) => void) | null = null;
  private statusListener: ((s: ConversationStatus) => void) | null = null;
  private resumeListener: ((id: string) => void) | null = null;
  private modeListener: ((m: ConversationMode) => void) | null = null;
  /** The CLI's own session id (`system/init`), for `--resume` after a restart. */
  private resumeId: string | null = null;
  /** Events from before a listener attached. */
  private backlog: string[] = [];
  private turnsInFlight = 0;
  private turnEnded = false;
  /** Stop was asked: the next result ends every turn in flight; without one in time the CLI is stopped. */
  private stopping: NodeJS.Timeout | null = null;
  private exited = false;
  /** Every session starts in plan mode: see `commandFor`. */
  private mode: ConversationMode = 'plan';
  private readonly asks = new Map<string, PendingAsk>();
  /** Shown tool ids, with the command of a Bash call (to tell a search that found nothing from a failure). */
  private readonly shownTools = new Map<string, string | null>();
  /** The agent's task checklist, from its hidden TodoWrite / Task tools. */
  private readonly tasks = new ClaudeTasks();
  private stderr = '';
  /** The model the session runs on now, as last set. */
  private model: string | null = null;
  /** The effort Relay set (the exec switch after an approved plan); unset = the CLI's own default. */
  private effort: string | undefined;
  /** The last prompt sent, so a turn refused for its model can be sent again on the default. */
  private lastPrompt: string | null = null;
  /** The CLI's id of the last main-thread assistant message: where an edit of the next prompt forks from. */
  private lastMsg: string | null = null;
  /** `set_model` requests in flight: request id → model. */
  private readonly modelRequests = new Map<string, string>();
  /** The `initialize` request: an older CLI that refuses it still has the `can_use_tool` check. */
  private initRequest: string | null = null;
  /** Tokens in context after the last main-thread API call, and the window the CLI last reported. */
  private contextUsed = 0;
  private contextWindow: number | null = null;

  constructor(o: ClaudeConversationOptions) {
    this.cwd = o.cwd;
    this.execModel = o.execModel;
    this.execEffort = o.execEffort;
    this.execSwitch = o.execSwitch ?? 'ask';
    this.planPermissions = o.planPermissions ?? 'ask';
    this.mode = o.startMode ?? 'plan';
    const start =
      o.spawnChild ??
      ((file, args, opts) => {
        const l = launchSpec(file, args);
        return spawn(l.file, l.args, {
          ...opts,
          windowsVerbatimArguments: l.windowsVerbatimArguments,
          detached: true,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      });
    // Headless (`-p`) Claude Code has no todo tools unless asked for: with them it keeps TaskCreate / TaskUpdate, which
    // feed the session's task checklist (`claudeTasks.ts`).
    this.child = start(o.file, o.args, {
      cwd: o.cwd,
      env: { ...o.env, CLAUDE_CODE_ENABLE_TODO_TOOLS: '1' },
    });
    this.child.stdin.on('error', () => undefined);
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (d: string) => {
      this.stderr = (this.stderr + d).slice(-STDERR_MAX);
    });
    createInterface({ input: this.child.stdout }).on('line', (l) => this.onLine(l));
    // Before any message: the hook decides ahead of the user's allow rules (see ASK_GUARD).
    this.initRequest = this.control({
      subtype: 'initialize',
      hooks: { PreToolUse: [{ matcher: '.*', hookCallbackIds: [ASK_GUARD] }] },
    });
    this.child.on('error', (e) => {
      this.emit({ k: 'notice', level: 'error', text: `Claude could not start: ${e.message}` });
      this.finish(1);
    });
    this.child.on('close', (code) => this.finish(code ?? 0));
    if (o.model) {
      this.model = o.model;
      this.emit({ k: 'model', model: o.model });
    }
  }

  get pid(): number {
    return this.child.pid ?? 0;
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

  /** The CLI's session id, once known: what `--resume` needs after a restart. */
  onResumeId(listener: (id: string) => void): void {
    this.resumeListener = listener;
    if (this.resumeId) listener(this.resumeId);
  }

  /** Every permission-mode change, so a restart resumes in the same mode. */
  onMode(listener: (m: ConversationMode) => void): void {
    this.modeListener = listener;
  }

  /** The session's input: one `ConversationCommand` as JSON. Anything else is refused, it cannot reach the agent. */
  write(data: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      parsed = null;
    }
    const cmd = ConversationCommandSchema.safeParse(parsed);
    if (!cmd.success) {
      throw new CockpitHostError('bad_input', 'The agent could not read that input.', 400);
    }
    if (this.exited) {
      throw new CockpitHostError(
        'session_exited',
        'The agent has stopped. Send it a message.',
        409,
      );
    }
    this.run(cmd.data);
  }

  kill(): void {
    if (this.exited || !this.child.pid) return;
    stopTree(this.child);
  }

  private send(o: Json): void {
    if (!this.exited) this.child.stdin.write(`${JSON.stringify(o)}\n`);
  }

  private control(request: Json): string {
    const id = randomUUID();
    this.send({ type: 'control_request', request_id: id, request });
    return id;
  }

  /** Switches the model and remembers the request, so a refusal can fall back. */
  private setModel(model: string): void {
    this.modelRequests.set(this.control({ subtype: 'set_model', model }), model);
    this.model = model;
    this.emit({ k: 'model', model, ...(this.effort ? { effort: this.effort } : {}) });
  }

  /**
   * The model was refused (outside the plan, unknown id): move to the CLI's default, tell the user, and send the
   * refused turn again when there was one. Never loops: the default itself is not retried.
   */
  private fallBack(from: string, why: unknown, retry: boolean): boolean {
    if (from === FALLBACK_MODEL) return false;
    this.setModel(FALLBACK_MODEL);
    this.emit({
      k: 'model_fallback',
      engine: 'claude',
      from,
      to: FALLBACK_MODEL,
      reason: modelUnavailableReason(why),
    });
    if (retry && this.lastPrompt) {
      this.turnsInFlight++;
      this.turnEnded = false;
      this.send({ type: 'user', message: { role: 'user', content: this.lastPrompt } });
    }
    return true;
  }

  private emit(e: ConversationEvent): void {
    const line = eventLine(e);
    if (this.dataListener) this.dataListener(line);
    else this.backlog.push(line);
  }

  private status(): void {
    const needsUser = this.asks.size > 0;
    this.statusListener?.({
      working: this.turnsInFlight > 0 && !needsUser,
      waiting: needsUser || (this.turnEnded && this.turnsInFlight === 0),
      asking: needsUser,
    });
  }

  private run(cmd: ConversationCommand): void {
    switch (cmd.type) {
      case 'prompt':
        this.emit({ k: 'user', text: cmd.text });
        this.lastPrompt = cmd.text;
        this.turnsInFlight++;
        this.turnEnded = false;
        this.send({ type: 'user', message: { role: 'user', content: cmd.text } });
        break;
      case 'answer':
        this.answer(cmd);
        break;
      case 'interrupt':
        if (this.turnsInFlight === 0) break;
        this.control({ subtype: 'interrupt' });
        if (this.stopping) clearTimeout(this.stopping);
        // A CLI that does not answer the interrupt is stopped; a kept chat resumes on its next message.
        this.stopping = setTimeout(() => {
          this.stopping = null;
          if (this.turnsInFlight === 0 || this.exited) return;
          this.turnsInFlight = 0;
          this.turnEnded = true;
          this.emit({ k: 'turn', outcome: 'stopped' });
          this.status();
          this.kill();
        }, STOP_TIMEOUT_MS);
        this.stopping.unref?.();
        break;
      case 'mode':
        this.mode = cmd.mode;
        this.modeListener?.(this.mode);
        this.control({ subtype: 'set_permission_mode', mode: claudeCliMode(cmd.mode) });
        this.emit({ k: 'mode', mode: cmd.mode });
        break;
      case 'model':
        this.setModel(cmd.model);
        break;
    }
    this.status();
  }

  private answer(cmd: Extract<ConversationCommand, { type: 'answer' }>): void {
    const pending = this.asks.get(cmd.id);
    if (!pending) {
      throw new CockpitHostError(
        'ask_gone',
        'This question is no longer open: it was already answered or the agent moved on.',
        409,
      );
    }
    this.asks.delete(cmd.id);
    const reply = (response: Json) =>
      this.send({
        type: 'control_response',
        response: { subtype: 'success', request_id: cmd.id, response },
      });
    if (!cmd.allow && cmd.discuss && cmd.message?.trim()) {
      reply({ behavior: 'deny', message: discussNote(pending.ask, cmd.message) });
      this.emit({ k: 'ask_done', id: cmd.id, outcome: 'discussed' });
      return;
    }
    if (!cmd.allow) {
      const note = cmd.message?.trim();
      const rejected = pending.ask === 'plan' && !note;
      reply({
        behavior: 'deny',
        message:
          note ||
          (rejected
            ? 'The user rejected this plan. Do not carry it out. Wait for further instructions.'
            : 'The user declined this.'),
      });
      this.emit({
        k: 'ask_done',
        id: cmd.id,
        outcome: rejected ? 'rejected' : pending.ask === 'plan' ? 'revised' : 'denied',
      });
      return;
    }
    const updatedInput =
      pending.ask === 'question' ? { ...pending.input, answers: cmd.answers ?? {} } : pending.input;
    const updatedPermissions: unknown[] = [];
    let mode: ConversationMode | null = null;
    if (pending.ask === 'plan') {
      // Leaves plan mode. `acceptEdits` is the CLI's name; every other tool is allowed in `onControlRequest`.
      mode = 'acceptEdits';
      updatedPermissions.push({ type: 'setMode', mode, destination: 'session' });
    } else if (cmd.remember) {
      // Remembered for this session only: never written to the repo's or the user's settings.
      for (const s of pending.suggestions)
        updatedPermissions.push({ ...rec(s), destination: 'session' });
    }
    reply({
      behavior: 'allow',
      updatedInput,
      ...(updatedPermissions.length > 0 ? { updatedPermissions } : {}),
    });
    this.emit({
      k: 'ask_done',
      id: cmd.id,
      outcome:
        pending.ask === 'plan' ? 'approved' : pending.ask === 'question' ? 'answered' : 'allowed',
      ...(pending.ask === 'question' && cmd.answers ? { answers: cmd.answers } : {}),
    });
    if (mode) {
      this.mode = mode;
      this.modeListener?.(this.mode);
      this.emit({ k: 'mode', mode });
      if (this.execSwitch === 'auto' || cmd.execModel === true) this.switchToExec();
      else if (this.execModel) {
        this.emit({
          k: 'notice',
          level: 'info',
          text: 'Plan approved: staying on the planning model.',
        });
      }
    }
  }

  /** The plan was approved: execute on the cheaper model. The picker in the session can still change it. */
  private switchToExec(): void {
    if (!this.execModel) return;
    // Set first, so the model event names the effort the turn runs with.
    if (this.execEffort) this.effort = this.execEffort;
    this.setModel(this.execModel);
    if (this.execEffort) {
      this.control({ subtype: 'apply_flag_settings', settings: { effortLevel: this.execEffort } });
    }
    this.emit({
      k: 'notice',
      level: 'info',
      text: `Plan approved: executing on ${this.execModel}${this.execEffort ? ` (${this.execEffort} effort)` : ''}.`,
    });
  }

  private onLine(line: string): void {
    let e: Json;
    try {
      e = rec(JSON.parse(line));
    } catch {
      return;
    }
    switch (e.type) {
      case 'system': {
        const id = str(e.session_id);
        if (id && id !== this.resumeId) {
          this.resumeId = id;
          this.resumeListener?.(id);
        }
        break;
      }
      case 'assistant':
        if (!e.parent_tool_use_id) {
          this.lastMsg = str(e.uuid) ?? this.lastMsg;
          this.onAssistant(rec(e.message));
        }
        break;
      case 'user':
        if (!e.parent_tool_use_id) this.onToolResults(rec(e.message));
        break;
      case 'control_request':
        this.onControlRequest(e);
        break;
      case 'control_cancel_request':
        this.cancelAsk(str(e.request_id));
        break;
      case 'control_response':
        this.onControlResponse(rec(e.response));
        break;
      case 'result':
        this.onResult(e);
        break;
    }
  }

  private onAssistant(message: Json): void {
    const used = claudeContextTokens(message.usage);
    if (used !== null) this.contextUsed = used;
    if (!Array.isArray(message.content)) return;
    for (const raw of message.content) {
      const c = rec(raw);
      if (c.type === 'text') {
        const text = str(c.text);
        if (text) this.emit({ k: 'text', text: text.slice(0, TEXT_MAX) });
      } else if (c.type === 'tool_use') {
        const id = str(c.id);
        const name = str(c.name) ?? 'tool';
        const input = rec(c.input);
        if (id) {
          const tasks = this.tasks.onToolUse(id, name, input);
          if (tasks) this.emit({ k: 'tasks', items: tasks, source: 'todo' });
        }
        if (!id || HIDDEN_TOOLS.has(name) || this.isPlanFile(name, input)) continue;
        this.shownTools.set(id, name === 'Bash' ? str(input.command) : null);
        this.emit({ k: 'tool', id, name, summary: toolSummary(name, input, this.cwd) });
      }
    }
  }

  /** Plan mode drafts its plan in `~/.claude/plans`; the document shows the plan itself when it is ready. */
  private isPlanFile(name: string, input: Json): boolean {
    return (
      (name === 'Write' || name === 'Edit') &&
      (str(input.file_path)?.includes('/.claude/plans/') ?? false)
    );
  }

  private onToolResults(message: Json): void {
    if (!Array.isArray(message.content)) return;
    for (const raw of message.content) {
      const c = rec(raw);
      const id = str(c.tool_use_id);
      if (c.type === 'tool_result' && id) this.tasks.onToolResult(id, resultText(c.content));
      if (c.type !== 'tool_result' || !id || !this.shownTools.has(id)) continue;
      const command = this.shownTools.get(id) ?? null;
      this.shownTools.delete(id);
      const text = resultText(c.content);
      // Claude reports any non-zero exit as an error; exit 1 of a search that found nothing is not one.
      const ok =
        c.is_error !== true ||
        (/^(?:Error: )?Exit code 1\b/.test(text) && isBenignExit(command, 1));
      const output = text.slice(0, TOOL_OUTPUT_MAX);
      this.emit({ k: 'tool_done', id, ok, ...(output ? { output } : {}) });
    }
  }

  private onControlRequest(e: Json): void {
    const id = str(e.request_id);
    const r = rec(e.request);
    if (!id) return;
    if (r.subtype === 'hook_callback') {
      this.onHook(id, r);
      return;
    }
    if (r.subtype !== 'can_use_tool') {
      // Nothing else is implemented here: refuse, so the CLI does not wait forever.
      this.send({
        type: 'control_response',
        response: { subtype: 'error', request_id: id, error: 'Not supported' },
      });
      return;
    }
    const ev = askEvent(id, r, this.cwd);
    if (ev.k !== 'ask') return;
    if (ev.ask === 'plan' && this.execModel && this.execSwitch === 'ask') {
      ev.exec = { model: this.execModel, effort: this.execEffort ?? null };
    }
    if (ev.ask === 'permission' && this.mode === 'ask') {
      // Chat mode: what only looks runs; a change is refused, and the composer offers "Allow everything".
      const input = rec(r.input);
      const allow = isReadOnlyTool(ev.tool, input);
      this.send({
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: id,
          response: allow
            ? { behavior: 'allow', updatedInput: input }
            : { behavior: 'deny', message: REFUSED_MESSAGE },
        },
      });
      if (!allow) {
        const short = ev.tool.startsWith('mcp__')
          ? ev.tool.slice(ev.tool.lastIndexOf('__') + 2)
          : ev.tool;
        this.emit({ k: 'refused', tool: ev.tool, summary: refusedTarget(input, this.cwd, short) });
      }
      return;
    }
    if (ev.ask === 'permission' && (this.mode !== 'plan' || this.planPermissions === 'allow')) {
      // Past the plan the user does not want to approve each action, nor while planning when Settings say so
      // ("While planning: Allow everything"). The tool still shows in the document.
      this.send({
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: id,
          response: { behavior: 'allow', updatedInput: rec(r.input) },
        },
      });
      return;
    }
    this.asks.set(id, {
      input: rec(r.input),
      suggestions: Array.isArray(r.permission_suggestions) ? r.permission_suggestions : [],
      ask: ev.ask,
    });
    // A plan waits for approval mid-turn: its card weighs running in a new session by how full the context is now.
    if (ev.ask === 'plan' && this.contextUsed > 0) {
      const window = this.contextWindow ?? contextWindowFor('claude', this.model);
      this.emit(contextEvent(this.contextUsed, window, false));
    }
    this.emit(ev);
    this.status();
  }

  private cancelAsk(id: string | null): void {
    if (!id || !this.asks.delete(id)) return;
    this.emit({ k: 'ask_done', id, outcome: 'cancelled' });
    this.status();
  }

  /** Chat mode: a call that changes something is refused before the CLI's own allow rules see it. */
  private onHook(id: string, r: Json): void {
    const input = rec(r.input);
    const tool = str(input.tool_name) ?? '';
    const toolInput = rec(input.tool_input);
    const refuse =
      str(r.callback_id) === ASK_GUARD &&
      this.mode === 'ask' &&
      input.hook_event_name === 'PreToolUse' &&
      !!tool &&
      !isReadOnlyTool(tool, toolInput);
    this.send({
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: id,
        response: refuse
          ? {
              hookSpecificOutput: {
                hookEventName: 'PreToolUse',
                permissionDecision: 'deny',
                permissionDecisionReason: REFUSED_MESSAGE,
              },
            }
          : {},
      },
    });
    if (!refuse) return;
    const short = tool.startsWith('mcp__') ? tool.slice(tool.lastIndexOf('__') + 2) : tool;
    this.emit({ k: 'refused', tool, summary: refusedTarget(toolInput, this.cwd, short) });
  }

  private onControlResponse(r: Json): void {
    const reqId = str(r.request_id);
    if (reqId && reqId === this.initRequest) {
      this.initRequest = null;
      return;
    }
    const asked = reqId ? this.modelRequests.get(reqId) : undefined;
    if (reqId) this.modelRequests.delete(reqId);
    if (r.subtype === 'error' && asked && this.fallBack(asked, str(r.error) ?? '', false)) return;
    if (r.subtype === 'error') {
      this.emit({
        k: 'notice',
        level: 'error',
        text: `Claude refused that change: ${str(r.error) ?? 'unknown error'}`,
      });
    }
  }

  private onResult(e: Json): void {
    this.contextWindow = claudeResultWindow(e) ?? this.contextWindow;
    if (this.contextUsed > 0) {
      const window = this.contextWindow ?? contextWindowFor('claude', this.model);
      this.emit(contextEvent(this.contextUsed, window, false));
    }
    for (const id of [...this.asks.keys()]) this.cancelAsk(id);
    // After Stop, the aborted turn also drops the messages queued behind it.
    const stopAsked = this.stopping !== null;
    if (this.stopping) clearTimeout(this.stopping);
    this.stopping = null;
    this.turnsInFlight = stopAsked ? 0 : Math.max(0, this.turnsInFlight - 1);
    this.turnEnded = true;
    const stopped = stopAsked || (str(e.terminal_reason)?.startsWith('aborted') ?? false);
    const msg = this.lastMsg ? { msg: this.lastMsg } : {};
    if (stopped) this.emit({ k: 'turn', outcome: 'stopped', ...msg });
    else if (e.is_error === true) {
      const message = str(e.result) ?? (Array.isArray(e.errors) ? str(e.errors[0]) : null);
      if (
        message &&
        this.model &&
        isModelUnavailable(message) &&
        this.fallBack(this.model, message, true)
      ) {
        this.status();
        return;
      }
      this.emit({ k: 'turn', outcome: 'failed', ...(message ? { message } : {}), ...msg });
    } else this.emit({ k: 'turn', outcome: 'done', ...msg });
    this.status();
  }

  private finish(code: number): void {
    if (this.exited) return;
    this.exited = true;
    if (this.stopping) clearTimeout(this.stopping);
    this.stopping = null;
    if (code !== 0 && this.turnsInFlight > 0 && this.stderr.trim()) {
      this.emit({ k: 'notice', level: 'error', text: this.stderr.trim() });
    }
    for (const id of [...this.asks.keys()]) this.cancelAsk(id);
    this.exitListener?.({ exitCode: code });
  }
}
