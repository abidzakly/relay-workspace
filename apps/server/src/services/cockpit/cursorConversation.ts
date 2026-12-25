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
  type TaskItem,
  taskStatus,
} from '@relay/shared';
import { eventLine } from './eventLine';
import type { NodePtyProcess } from '../ptyBackend';
import { launchSpec, stopTree } from '../../util/platform';
import { isModelUnavailable, modelUnavailableReason } from '../ai/modelFallback';
import { isBenignExit } from './benignExit';
import { toolSummary, type ConversationStatus } from './claudeConversation';
import { CockpitHostError } from './host';
import { discussNote } from './discuss';
import { BlockQuestions } from './blockQuestions';
import { BlockTasks } from './blockTasks';

/**
 * A Cursor session as a document, like `ClaudeConversation`. `cursor-agent` has no stdin protocol, so every turn is one
 * `cursor-agent -p --output-format stream-json` run that resumes the same chat (`--resume <chatId>`). Its events are
 * reduced to `ConversationEvent` lines on the session stream, so attach, replay and the host agent need no changes.
 *
 * Approval: a plan turn runs with `--mode plan` and ends with Cursor's `createPlan` tool; that plan becomes an `ask`
 * the user approves or revises. Headless Cursor approves its own `switchMode` out of plan mode, so a plan turn that
 * tries to leave plan mode is stopped on the spot. After approval the turns run with `--force` (edits and commands
 * without asking), as the user chose.
 */

const TOOL_OUTPUT_MAX = 1_500;
const TEXT_MAX = 100_000;
const STDERR_MAX = 2_000;
/** Text deltas are batched this long: one event per token would flood the ring buffer. */
const DELTA_FLUSH_MS = 120;

type Json = Record<string, unknown>;
const rec = (v: unknown): Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {};
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** Cursor's tool keys under the names the document already knows (`toolSummary`). Null = not shown. */
const TOOL_NAMES: Record<string, string | null> = {
  readToolCall: 'Read',
  editToolCall: 'Edit',
  writeToolCall: 'Write',
  deleteToolCall: 'Delete',
  shellToolCall: 'Bash',
  globToolCall: 'Glob',
  grepToolCall: 'Grep',
  lsToolCall: 'List',
  webSearchToolCall: 'WebSearch',
  webFetchToolCall: 'WebFetch',
  mcpToolCall: 'MCP',
  createPlanToolCall: null,
  switchModeToolCall: null,
  updateTodosToolCall: null,
  todoToolCall: null,
  // How Cursor finds its SwitchMode tool after approval: bookkeeping.
  getMcpToolsToolCall: null,
};

/** One Cursor tool call as `{name, summary}` for the document, or null when it is not shown. Pure; exported for tests. */
export function cursorTool(
  call: Json,
  cwd: string,
): { key: string; name: string; summary: string } | null {
  const key = Object.keys(call).find((k) => k.endsWith('ToolCall'));
  if (!key) return null;
  const mapped = key in TOOL_NAMES ? TOOL_NAMES[key] : key.replace(/ToolCall$/, '');
  if (mapped === null || mapped === undefined) return null;
  const args = rec(rec(call[key]).args);
  const input: Json = {
    path: args.path ?? args.targetDirectory,
    command: args.command,
    pattern: args.globPattern ?? args.pattern ?? args.query,
    url: args.url,
    query: args.searchTerm ?? args.query,
  };
  let summary: string;
  switch (mapped) {
    case 'Delete':
      summary = `Deleted ${str(input.path) ?? 'a file'}`;
      break;
    case 'List':
      summary = `Listed ${str(input.path) ?? 'a folder'}`;
      break;
    case 'MCP':
      summary = `Used ${str(args.toolName) ?? str(args.name) ?? 'an MCP tool'}`;
      break;
    default:
      summary = toolSummary(mapped, input, cwd);
  }
  return { key, name: mapped, summary };
}

/**
 * Cursor's own todo list from an `updateTodosToolCall`: `merge` = the items update the list by id, else they replace it.
 * Null when the call is not one. Pure; exported for tests.
 */
export function cursorTodos(
  call: Json,
): { merge: boolean; todos: { id: string; text: string; status: TaskItem['status'] }[] } | null {
  const raw = call.updateTodosToolCall ?? call.todoToolCall;
  if (raw === undefined) return null;
  const args = rec(rec(raw).args);
  const list = Array.isArray(args.todos) ? args.todos : [];
  const todos = list.flatMap((t, i) => {
    const o = rec(t);
    const text = str(o.content) ?? str(o.text);
    const id = str(o.id) ?? String(i);
    return text ? [{ id, text: text.slice(0, 500), status: taskStatus(str(o.status)) }] : [];
  });
  return { merge: args.merge === true, todos };
}

/** A tool call's outcome: ok, plus a short output for the expanded row. */
function toolResult(call: Json, key: string): { ok: boolean; output: string } {
  const result = rec(rec(call[key]).result);
  const err = rec(result.error);
  if (Object.keys(err).length > 0 || result.rejected) {
    const msg = str(err.modelVisibleError) ?? str(err.error) ?? str(err.message) ?? 'Failed';
    return { ok: false, output: msg };
  }
  const ok = rec(result.success);
  const output =
    [str(ok.stdout), str(ok.stderr)].filter(Boolean).join('\n') ||
    str(ok.content) ||
    str(ok.diffString) ||
    '';
  const exit = typeof ok.exitCode === 'number' ? ok.exitCode : 0;
  const command = str(rec(rec(call[key]).args).command);
  return { ok: exit === 0 || isBenignExit(command, exit), output };
}

export interface CursorConversationOptions {
  file: string;
  /** Per-turn arguments besides print/stream/mode/resume, e.g. `--model x`, `--approve-mcps`. */
  args: string[];
  cwd: string;
  env: Record<string, string>;
  model?: string;
  /** `plan` (default): the first turns plan, nothing is edited until a plan is approved. */
  startMode?: ConversationMode;
  /** Pass `--force` once out of plan mode (the user's choice for sessions; a device test does without). */
  forceAfterPlan?: boolean;
  /** A chat to continue (`--resume`), e.g. after the host restarted. */
  resumeId?: string;
  /** Tests inject a fake child. */
  spawnChild?: (
    file: string,
    args: string[],
    o: { cwd: string; env: Record<string, string> },
  ) => ChildProcessWithoutNullStreams;
}

/** Where a refused model falls back to: Cursor picks the model itself. */
const FALLBACK_MODEL = 'auto';

export class CursorConversation implements NodePtyProcess {
  private readonly o: CursorConversationOptions;
  private child: ChildProcessWithoutNullStreams | null = null;
  private dataListener: ((data: string) => void) | null = null;
  private exitListener: ((e: { exitCode: number }) => void) | null = null;
  private statusListener: ((s: ConversationStatus) => void) | null = null;
  private backlog: string[] = [];
  private mode: ConversationMode;
  private chatId: string | null = null;
  private resumeListener: ((id: string) => void) | null = null;
  private modeListener: ((m: ConversationMode) => void) | null = null;
  /** Prompts sent while a turn runs; they run in order. */
  private readonly queue: { text: string; mode: ConversationMode }[] = [];
  private turnEnded = false;
  private exited = false;
  /** The plan waiting for the user, by ask id. */
  private pendingPlan: string | null = null;
  /** Cards from the agent's ` ```relay-questions ` blocks. */
  private readonly questions = new BlockQuestions('cursor', (e) => this.emit(e));
  /** The task checklist: Cursor's own todo tool, else ` ```relay-tasks ` blocks. */
  private readonly tasks = new BlockTasks((e) => this.emit(e));
  private readonly todos = new Map<string, TaskItem>();
  private plans = 0;
  // Per turn:
  private turnMode: ConversationMode = 'plan';
  private planText: string | null = null;
  private sawDeltas = false;
  private delta = '';
  private deltaTimer: NodeJS.Timeout | null = null;
  private readonly shownTools = new Map<string, string>();
  private gotResult = false;
  private stopReason: 'user' | 'plan_escape' | null = null;
  private stderr = '';
  /** The start of stderr: the tail above drops it, and Cursor says why it refused a model in the first line. */
  private stderrHead = '';
  /** Per-turn args; the model in them moves to `auto` when Cursor refuses it. */
  private readonly args: string[];
  /** The running turn, so a turn refused for its model can run again on `auto`. */
  private turn: { text: string; mode: ConversationMode } | null = null;

  constructor(o: CursorConversationOptions) {
    this.o = o;
    this.args = [...o.args];
    this.mode = o.startMode ?? 'plan';
    this.chatId = o.resumeId ?? null;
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

  /** The chat id, once known: what `--resume` needs after a restart. */
  onResumeId(listener: (id: string) => void): void {
    this.resumeListener = listener;
    if (this.chatId) listener(this.chatId);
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
    this.stopTurn('user');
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
        this.stopTurn('user');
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
          text: 'Cursor keeps the model it started on: start a new session to change it.',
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
      this.enqueue(
        'The user approved your plan. First call SwitchMode to switch to agent mode (plan mode cannot edit), then carry the plan out.',
        this.mode,
      );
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

  private startTurn(text: string, mode: ConversationMode): void {
    this.turn = { text, mode };
    this.turnMode = mode;
    this.turnEnded = false;
    this.planText = null;
    this.sawDeltas = false;
    this.gotResult = false;
    this.stopReason = null;
    this.stderr = '';
    this.stderrHead = '';
    this.shownTools.clear();
    const args = [
      '-p',
      '--output-format',
      'stream-json',
      '--stream-partial-output',
      '--trust',
      ...this.args,
      // Chat (`ask`): Cursor's own read-only Q&A mode.
      ...(mode === 'plan' || mode === 'ask'
        ? ['--mode', mode]
        : this.o.forceAfterPlan
          ? ['--force']
          : []),
      ...(this.chatId ? ['--resume', this.chatId] : []),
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
        text: `Cursor could not start: ${(e as Error).message}`,
      });
      this.endTurn();
      return;
    }
    this.child = child;
    child.stdin.on('error', () => undefined);
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d: string) => {
      if (this.stderrHead.length < 512) this.stderrHead = (this.stderrHead + d).slice(0, 512);
      this.stderr = (this.stderr + d).slice(-STDERR_MAX);
    });
    createInterface({ input: child.stdout }).on('line', (l) => {
      if (this.child === child) this.onLine(l);
    });
    child.on('error', (e) => {
      if (this.child !== child) return;
      this.emit({ k: 'notice', level: 'error', text: `Cursor could not start: ${e.message}` });
    });
    child.on('close', (code) => {
      if (this.child === child) this.onTurnExit(code ?? 0);
    });
    // The standing checklist note rides on the chat's first prompt; a resumed chat already has it.
    child.stdin.end(
      this.chatId
        ? text
        : `${relayTasksInstruction()}\n${relayShipInstruction()}\n${relayActionsInstruction()}\n${relayCalloutsInstruction()}\n\n${text}`,
    );
    this.status();
  }

  private stopTurn(reason: 'user' | 'plan_escape'): void {
    const child = this.child;
    if (!child?.pid) return;
    this.stopReason = reason;
    stopTree(child);
  }

  private onLine(line: string): void {
    let e: Json;
    try {
      e = rec(JSON.parse(line));
    } catch {
      return;
    }
    switch (e.type) {
      case 'system':
        if (!this.chatId) {
          this.chatId = str(e.session_id);
          if (this.chatId) this.resumeListener?.(this.chatId);
        }
        break;
      case 'assistant':
        this.onAssistant(e);
        break;
      case 'tool_call':
        this.onToolCall(e);
        break;
      case 'result':
        this.onResult(e);
        break;
    }
  }

  private onAssistant(e: Json): void {
    const content = rec(e.message).content;
    if (!Array.isArray(content)) return;
    const text = content
      .map((c) => (rec(c).type === 'text' ? (str(rec(c).text) ?? '') : ''))
      .join('');
    if (!text) return;
    // With partial output, deltas carry a timestamp; the closing message repeats the whole text and is skipped.
    if (typeof e.timestamp_ms === 'number') {
      this.sawDeltas = true;
      this.delta += text;
      this.deltaTimer ??= setTimeout(() => this.flushDelta(), DELTA_FLUSH_MS);
    } else if (!this.sawDeltas) {
      this.emit({ k: 'text', text: text.slice(0, TEXT_MAX) });
    } else {
      // The next message of the turn streams as a new block.
      this.flushDelta();
      this.sawDeltas = false;
    }
  }

  private onToolCall(e: Json): void {
    const id = str(e.call_id);
    const call = rec(e.tool_call);
    if (!id) return;
    if (e.subtype === 'started') {
      if (this.turnMode === 'plan' && 'switchModeToolCall' in call) {
        // Headless, Cursor would approve this itself and start editing: only the user leaves plan mode.
        this.stopTurn('plan_escape');
        return;
      }
      const todos = cursorTodos(call);
      if (todos) {
        if (!todos.merge) this.todos.clear();
        for (const t of todos.todos) this.todos.set(t.id, { text: t.text, status: t.status });
        this.tasks.native([...this.todos.values()]);
        return;
      }
      const t = cursorTool(call, this.o.cwd);
      if (!t) return;
      this.shownTools.set(id, t.key);
      this.emit({ k: 'tool', id, name: t.name, summary: t.summary });
      return;
    }
    if (e.subtype !== 'completed') return;
    if ('createPlanToolCall' in call) {
      const plan = str(rec(rec(call.createPlanToolCall).args).plan);
      if (plan) this.planText = plan.slice(0, TEXT_MAX);
      return;
    }
    const key = this.shownTools.get(id);
    if (!key) return;
    this.shownTools.delete(id);
    const r = toolResult(call, key);
    this.emit({
      k: 'tool_done',
      id,
      ok: r.ok,
      ...(r.output ? { output: r.output.slice(0, TOOL_OUTPUT_MAX) } : {}),
    });
  }

  /** The model in this session's args, if any. */
  private currentModel(): string | null {
    const at = this.args.indexOf('--model');
    return at >= 0 ? (this.args[at + 1] ?? null) : null;
  }

  /**
   * Cursor refused the model (not in the account's plan, unknown id): switch to `auto`, tell the user, and queue the
   * same turn again. Never loops: `auto` itself is not retried.
   */
  private fallBack(why: string): boolean {
    const from = this.currentModel();
    if (!from || from === FALLBACK_MODEL || !this.turn || !isModelUnavailable(why)) return false;
    this.args[this.args.indexOf('--model') + 1] = FALLBACK_MODEL;
    this.emit({ k: 'model', model: FALLBACK_MODEL });
    this.emit({
      k: 'model_fallback',
      engine: 'cursor',
      from,
      to: FALLBACK_MODEL,
      reason: modelUnavailableReason(why),
    });
    this.queue.unshift(this.turn);
    return true;
  }

  private onResult(e: Json): void {
    this.gotResult = true;
    if (e.is_error === true && this.fallBack(str(e.result) ?? '')) return;
    if (e.is_error === true) {
      const message = str(e.result);
      this.emit({ k: 'turn', outcome: 'failed', ...(message ? { message } : {}) });
    } else this.emit({ k: 'turn', outcome: 'done' });
    // A turn that asks questions is not a plan.
    if (e.is_error !== true && this.questions.turnDone()) return;
    if (this.turnMode === 'plan' && this.planText) {
      const id = `cursor-plan-${++this.plans}`;
      this.pendingPlan = id;
      this.emit({
        k: 'ask',
        id,
        ask: 'plan',
        tool: 'createPlan',
        summary: 'The plan is ready for your review',
        detail: null,
        plan: this.planText,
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
    for (const id of this.shownTools.keys()) this.emit({ k: 'tool_done', id, ok: false });
    this.shownTools.clear();
    if (this.stopReason === 'plan_escape') {
      this.emit({
        k: 'notice',
        level: 'error',
        text: 'Cursor tried to leave plan mode before you approved a plan, so the turn was stopped. Ask it for a plan, or switch the session out of plan mode.',
      });
      this.emit({ k: 'turn', outcome: 'stopped' });
    } else if (this.stopReason === 'user') {
      this.emit({ k: 'turn', outcome: 'stopped' });
    } else if (!this.gotResult && this.fallBack(this.stderrHead)) {
      // Queued again on `auto`: endTurn starts it.
    } else if (!this.gotResult) {
      const message = this.stderr.trim() || `cursor-agent exited with ${code}`;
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
