import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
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
import type { NodePtyProcess } from '../ptyBackend';
import { launchSpec, stopTree } from '../../util/platform';
import { isModelUnavailable, modelUnavailableReason } from '../ai/modelFallback';
import { AGENT_RULES } from './agentRules';
import { isBenignExit } from './benignExit';
import { refusedTarget } from './readOnlyTools';
import { toolSummary, type ConversationStatus } from './claudeConversation';
import { CockpitHostError } from './host';
import { discussNote } from './discuss';
import { BlockQuestions } from './blockQuestions';
import { BlockTasks } from './blockTasks';
import { codexThreadContext, contextEvent, contextWindowFor } from './contextWindow';

/**
 * A Codex session as a document, like `CursorConversation`: every turn is one `codex exec --json` run, the first one
 * starting a thread and the next ones continuing it (`codex exec resume <thread_id>`). Its JSONL events are reduced to
 * `ConversationEvent` lines, so attach, replay and the host agent need no changes.
 *
 * Approval: plan turns run in Codex's `read-only` sandbox (measured: file writes and `touch` fail), and the turn's last
 * message is the plan the user approves or revises. After approval the turns run in `danger-full-access` with
 * `approval_policy="never"`, the same access Claude gets after approval: `workspace-write` keeps `.git` read-only and
 * turns network off, so the agent could not commit or push. No prompts (headless cannot answer one). `exec resume` has
 * no `--sandbox` flag, so the sandbox is always set with `-c sandbox_mode=…`.
 * The user's standing rules go in front of the first prompt instead of an `AGENTS.md`, which repos often track.
 */

const TOOL_OUTPUT_MAX = 1_500;
const TEXT_MAX = 100_000;
const STDERR_MAX = 2_000;

type Json = Record<string, unknown>;
const rec = (v: unknown): Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {};
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

const IMAGE_RE = /\.(png|jpe?g|gif|webp)$/i;

/** Image files listed by `withAttachmentPaths` in a prompt: Codex gets them as images (`-i`). Pure; exported for tests. */
export function attachedImages(text: string): string[] {
  const at = text.lastIndexOf('Attachments saved on this machine.');
  if (at < 0) return [];
  return text
    .slice(at)
    .split('\n')
    .map((l) => /^- (\/.+)$/.exec(l.trim())?.[1] ?? null)
    .filter((p): p is string => p !== null && IMAGE_RE.test(p));
}

/** Chat mode, on Codex: the read-only sandbox, and the agent is told so before the user's message. */
const ASK_NOTE =
  'Chat mode: you are in a read-only sandbox. Read, search and answer; do not try to edit files or run commands that ' +
  'change things. If a change is needed, say what you would change; the user can switch to "Allow everything".';

/** A write the read-only sandbox stopped: an edit, or a command that failed on the read-only file system. */
const SANDBOX_REFUSAL =
  /read-only file system|operation not permitted|permission denied|EROFS|EPERM/i;

/** A `command_execution` shown like Claude's Bash: the zsh wrapper Codex adds is taken off. */
function commandOf(cmd: string): string {
  const m = /^\/bin\/(?:ba|z)?sh -lc (['"])([\s\S]*)\1$/.exec(cmd.trim());
  return (m ? m[2]!.replace(/\\"/g, '"') : cmd).slice(0, 300);
}

/** One Codex item as `{name, summary}` for the document, or null when it is not shown. Pure; exported for tests. */
export function codexTool(item: Json, cwd: string): { name: string; summary: string } | null {
  switch (item.type) {
    case 'command_execution':
      return {
        name: 'Bash',
        summary: toolSummary('Bash', { command: commandOf(str(item.command) ?? '') }, cwd),
      };
    case 'file_change': {
      const changes = Array.isArray(item.changes) ? item.changes.map(rec) : [];
      const paths = changes.map((c) => str(c.path)).filter((p): p is string => p !== null);
      const first = paths[0];
      const name = changes.some((c) => c.kind === 'add') ? 'Write' : 'Edit';
      return {
        name,
        summary:
          paths.length > 1
            ? `Edited ${paths.length} files`
            : toolSummary(name, { path: first ?? null }, cwd),
      };
    }
    case 'mcp_tool_call':
      return {
        name: 'MCP',
        summary: `Used ${[str(item.server), str(item.tool)].filter(Boolean).join('/') || 'an MCP tool'}`,
      };
    case 'web_search':
      return { name: 'WebSearch', summary: toolSummary('WebSearch', { query: item.query }, cwd) };
    default:
      return null;
  }
}

export interface CodexConversationOptions {
  file: string;
  /** Per-turn arguments besides exec/resume, `--json`, the sandbox and the prompt, e.g. `-m x`, `-c mcp_servers…`. */
  args: string[];
  cwd: string;
  env: Record<string, string>;
  model?: string;
  /** `plan` (default): the first turns plan, nothing is edited until a plan is approved. */
  startMode?: ConversationMode;
  /** An AI device test: every turn read-only, no plan to approve. */
  readOnly?: boolean;
  /** A thread to continue (`exec resume`), e.g. after the host restarted. */
  resumeId?: string;
  /** Tests inject a fake child. */
  spawnChild?: (
    file: string,
    args: string[],
    o: { cwd: string; env: Record<string, string> },
  ) => ChildProcessWithoutNullStreams;
}

export class CodexConversation implements NodePtyProcess {
  private readonly o: CodexConversationOptions;
  private child: ChildProcessWithoutNullStreams | null = null;
  private dataListener: ((data: string) => void) | null = null;
  private exitListener: ((e: { exitCode: number }) => void) | null = null;
  private statusListener: ((s: ConversationStatus) => void) | null = null;
  private backlog: string[] = [];
  private mode: ConversationMode;
  private threadId: string | null = null;
  private resumeListener: ((id: string) => void) | null = null;
  private modeListener: ((m: ConversationMode) => void) | null = null;
  /** Prompts sent while a turn runs; they run in order. */
  private readonly queue: { text: string; mode: ConversationMode }[] = [];
  private turnEnded = false;
  private exited = false;
  /** The plan waiting for the user, by ask id. */
  private pendingPlan: string | null = null;
  /** Cards from the agent's ` ```relay-questions ` blocks. */
  private readonly questions = new BlockQuestions('codex', (e) => this.emit(e));
  /** The task checklist: Codex's own `todo_list`, else ` ```relay-tasks ` blocks. */
  private readonly tasks = new BlockTasks((e) => this.emit(e));
  private plans = 0;
  /** Turns started: Codex numbers items per turn (`item_1`…), so ids carry the turn. */
  private turns = 0;
  // Per turn:
  private turnMode: ConversationMode = 'plan';
  private lastMessage: string | null = null;
  private readonly shownTools = new Set<string>();
  private gotResult = false;
  private failure: string | null = null;
  private stopped = false;
  private stderr = '';
  /** Per-turn args; the model in them is dropped (Codex's default) when Codex refuses it. */
  private readonly args: string[];
  private turn: { text: string; mode: ConversationMode } | null = null;

  constructor(o: CodexConversationOptions) {
    this.o = o;
    this.args = [...o.args];
    this.mode = o.startMode ?? 'plan';
    this.threadId = o.resumeId ?? null;
    if (o.model) this.emit({ k: 'model', model: o.model });
    this.emit({ k: 'mode', mode: this.mode });
  }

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

  /** The thread id, once known: what `exec resume` needs after a restart. */
  onResumeId(listener: (id: string) => void): void {
    this.resumeListener = listener;
    if (this.threadId) listener(this.threadId);
  }

  onMode(listener: (m: ConversationMode) => void): void {
    this.modeListener = listener;
  }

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

  kill(): void {
    if (this.exited) return;
    this.queue.length = 0;
    this.stopTurn();
    this.finish(0);
  }

  /** How full the thread's context is, from its session log; nothing when the log has no token counts. */
  private emitContext(): void {
    if (!this.threadId) return;
    const home = this.o.env.CODEX_HOME?.trim() || join(homedir(), '.codex');
    const c = codexThreadContext(home, this.threadId);
    if (!c) return;
    this.emit(contextEvent(c.used, c.window ?? contextWindowFor('codex', this.o.model), false));
  }

  private emit(e: ConversationEvent): void {
    this.questions.see(e);
    this.tasks.see(e);
    const line = eventLine(e);
    if (this.dataListener) this.dataListener(line);
    else this.backlog.push(line);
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
          text: 'Codex keeps the model it started on: start a new session to change it.',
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

  private startTurn(text: string, mode: ConversationMode): void {
    this.turn = { text, mode };
    this.turns += 1;
    this.turnMode = mode;
    this.turnEnded = false;
    this.gotResult = false;
    this.failure = null;
    this.lastMessage = null;
    this.stopped = false;
    this.stderr = '';
    this.shownTools.clear();
    const sandbox =
      this.o.readOnly || mode === 'plan' || mode === 'ask' ? 'read-only' : 'danger-full-access';
    const images = attachedImages(text).flatMap((p) => ['-i', p]);
    const args = [
      'exec',
      ...(this.threadId ? ['resume', this.threadId] : []),
      '--json',
      '--skip-git-repo-check',
      '-c',
      `sandbox_mode="${sandbox}"`,
      '-c',
      'approval_policy="never"',
      ...this.args,
      ...images,
      '-',
    ];
    // Chat mode is said on every turn: the mode can change between turns of the same thread.
    const ask = mode === 'ask' && !this.o.readOnly ? `${ASK_NOTE}\n\n` : '';
    const prompt = this.threadId
      ? `${ask}${text}`
      : `${ask}${AGENT_RULES}\n${relayTasksInstruction()}\n${relayShipInstruction()}\n${relayActionsInstruction()}\n${relayCalloutsInstruction()}\n\n${mode === 'plan' && !this.o.readOnly ? 'Plan first: you are in a read-only sandbox until the user approves your plan. End with the plan.\n' : ''}\n${text}`;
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
        text: `Codex could not start: ${(e as Error).message}`,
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
      this.emit({ k: 'notice', level: 'error', text: `Codex could not start: ${e.message}` });
    });
    child.on('close', (code) => {
      if (this.child === child) this.onTurnExit(code ?? 0);
    });
    child.stdin.end(prompt);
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
    switch (e.type) {
      case 'thread.started':
        if (!this.threadId) {
          this.threadId = str(e.thread_id);
          if (this.threadId) this.resumeListener?.(this.threadId);
        }
        break;
      case 'item.started':
        this.onItem(rec(e.item), false);
        break;
      case 'item.updated':
        if (rec(e.item).type === 'todo_list') this.onItem(rec(e.item), false);
        break;
      case 'item.completed':
        this.onItem(rec(e.item), true);
        break;
      case 'turn.completed':
        this.gotResult = true;
        this.onTurnDone();
        break;
      case 'turn.failed':
        this.gotResult = true;
        this.failure = str(rec(e.error).message) ?? this.failure ?? 'Codex failed';
        this.onTurnFailed();
        break;
      case 'error':
        this.failure ??= str(e.message);
        break;
    }
  }

  private onItem(item: Json, done: boolean): void {
    const id = `codex-${this.turns}-${str(item.id) ?? ''}`;
    if (item.type === 'todo_list') {
      const list = Array.isArray(item.items) ? item.items : [];
      this.tasks.native(
        list.flatMap((raw) => {
          const t = rec(raw);
          const text = str(t.text);
          return text
            ? [
                {
                  text: text.slice(0, 500),
                  status: t.completed === true ? 'done' : 'pending',
                } as const,
              ]
            : [];
        }),
      );
      return;
    }
    if (item.type === 'agent_message') {
      const text = str(item.text);
      if (done && text) {
        this.lastMessage = text;
        this.emit({ k: 'text', text: text.slice(0, TEXT_MAX) });
      }
      return;
    }
    if (item.type === 'error') {
      const text = str(item.message);
      // "Model metadata … not found. Defaulting to fallback metadata" is a warning, not a failure.
      if (done && text && !/fallback metadata/i.test(text)) {
        this.emit({ k: 'notice', level: 'error', text });
      }
      return;
    }
    if (!done) {
      if (this.shownTools.has(id)) return;
      const t = codexTool(item, this.o.cwd);
      if (!t) return;
      this.shownTools.add(id);
      this.emit({ k: 'tool', id, name: t.name, summary: t.summary });
      return;
    }
    if (!this.shownTools.has(id)) {
      // Some items (a file change) arrive completed without a start.
      const t = codexTool(item, this.o.cwd);
      if (!t) return;
      this.emit({ k: 'tool', id, name: t.name, summary: t.summary });
    }
    this.shownTools.delete(id);
    const exit = typeof item.exit_code === 'number' ? item.exit_code : 0;
    // A search that found nothing exits 1 and Codex marks it failed; it is an answer, not an error.
    const benign =
      item.type === 'command_execution' && isBenignExit(commandOf(str(item.command) ?? ''), exit);
    const ok = benign || (item.status !== 'failed' && item.status !== 'declined' && exit === 0);
    const output =
      str(item.aggregated_output) ?? str(rec(item.error).message) ?? str(item.result) ?? '';
    this.emit({
      k: 'tool_done',
      id,
      ok,
      ...(output ? { output: output.slice(0, TOOL_OUTPUT_MAX) } : {}),
    });
    if (
      !ok &&
      this.turnMode === 'ask' &&
      !this.o.readOnly &&
      (item.type === 'file_change' || SANDBOX_REFUSAL.test(output))
    ) {
      const t = codexTool(item, this.o.cwd);
      const paths = (Array.isArray(item.changes) ? item.changes.map(rec) : [])
        .map((c) => str(c.path))
        .filter((p): p is string => p !== null);
      const target = refusedTarget(
        item.type === 'command_execution'
          ? { command: commandOf(str(item.command) ?? '') }
          : { path: paths.join(', ') },
        this.o.cwd,
        t?.name ?? 'a change',
      );
      if (t) this.emit({ k: 'refused', tool: t.name, summary: target });
    }
  }

  private onTurnDone(): void {
    this.emitContext();
    this.emit({ k: 'turn', outcome: 'done' });
    // A turn that asks questions is not a plan.
    if (this.questions.turnDone()) return;
    if (this.turnMode === 'plan' && !this.o.readOnly && this.lastMessage) {
      const id = `codex-plan-${++this.plans}`;
      this.pendingPlan = id;
      this.emit({
        k: 'ask',
        id,
        ask: 'plan',
        tool: 'plan',
        summary: 'The plan is ready for your review',
        detail: null,
        plan: parseRelayTasks(this.lastMessage).rest.slice(0, TEXT_MAX),
        questions: [],
        canRemember: false,
      });
    }
  }

  private currentModel(): string | null {
    const at = this.args.indexOf('-m');
    return at >= 0 ? (this.args[at + 1] ?? null) : null;
  }

  /** Codex refused the model: drop `-m` (Codex's default), tell the user, run the turn again. Never loops. */
  private fallBack(why: string): boolean {
    const from = this.currentModel();
    if (!from || !this.turn || !isModelUnavailable(why)) return false;
    this.args.splice(this.args.indexOf('-m'), 2);
    this.emit({ k: 'model', model: 'default' });
    this.emit({
      k: 'model_fallback',
      engine: 'codex',
      from,
      to: 'default',
      reason: modelUnavailableReason(why),
    });
    this.queue.unshift(this.turn);
    return true;
  }

  private onTurnFailed(): void {
    if (this.fallBack(this.failure ?? '')) return;
    this.emit({
      k: 'turn',
      outcome: 'failed',
      ...(this.failure ? { message: this.failure } : {}),
    });
  }

  private onTurnExit(code: number): void {
    if (this.exited) {
      this.child = null;
      return;
    }
    for (const id of this.shownTools) this.emit({ k: 'tool_done', id, ok: false });
    this.shownTools.clear();
    if (this.stopped) {
      this.emit({ k: 'turn', outcome: 'stopped' });
    } else if (!this.gotResult && this.fallBack(this.failure ?? this.stderr)) {
      // Queued again on the default model: endTurn starts it.
    } else if (!this.gotResult) {
      const message = this.failure ?? (this.stderr.trim() || `codex exited with ${code}`);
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
    if (this.pendingPlan) {
      this.emit({ k: 'ask_done', id: this.pendingPlan, outcome: 'cancelled' });
      this.pendingPlan = null;
    }
    this.exitListener?.({ exitCode: code });
  }
}
