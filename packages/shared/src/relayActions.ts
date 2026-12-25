import { z } from 'zod';
import { FindingSeveritySchema, type FindingSeverity } from './testBench';

/**
 * Next steps an agent suggests at the end of a reply: one fenced block of JSON (` ```relay-actions `). Relay hides it
 * from the chat and shows the actions as buttons in the box above the composer, after Relay's own (Review, Test it,
 * Push). The prompt and the parser share this file so they can't drift apart.
 */

export const RELAY_ACTIONS_FENCE = 'relay-actions';
export const RELAY_ACTIONS_MAX = 4;

export type RelayAction =
  /**
   * Sent to the agent as the user's next message. `mode: 'acceptEdits'`: it asks the agent to change something, so a
   * Chat (read-only) session moves to Allow everything before it is sent.
   */
  | { kind: 'reply'; label: string; text: string; mode?: 'acceptEdits' }
  /** A shell command, run in the session's workspace. */
  | { kind: 'run'; label: string; command: string }
  /** A page of Relay (an in-app path). */
  | { kind: 'page'; label: string; path: string }
  /** An https link, opened in a new tab. */
  | { kind: 'link'; label: string; url: string }
  /** A file of the workspace (relative path), opened in Relay's file viewer. */
  | { kind: 'file'; label: string; path: string; line?: number }
  /**
   * A new Test Bench finding, proposed by a session tied to a bench (`benchTools.ts`): opens the Log finding form
   * filled with it. `images`: names of images attached in this chat.
   */
  | {
      kind: 'finding-add';
      label: string;
      title: string;
      severity?: FindingSeverity;
      description?: string;
      steps?: string;
      expected?: string;
      actual?: string;
      images?: string[];
    }
  /** Close a Test Bench finding: asks first, with the reason editable. */
  | {
      kind: 'finding-close';
      label: string;
      id: string;
      status: 'wontfix' | 'verified';
      reason: string;
    };

export type RelayActionKind = RelayAction['kind'];

const RawSchema = z.object({
  kind: z.enum(['reply', 'run', 'page', 'link', 'file', 'finding-add', 'finding-close']),
  label: z.string().trim().min(1).max(80),
  text: z.string().trim().min(1).max(4_000).optional(),
  command: z.string().trim().min(1).max(4_000).optional(),
  path: z.string().trim().min(1).max(1_000).optional(),
  url: z.string().trim().min(1).max(2_000).optional(),
  line: z.number().int().positive().optional(),
  // Test Bench findings (`finding-add`, `finding-close`).
  title: z.string().trim().min(3).max(200).optional(),
  severity: z.unknown().optional(),
  description: z.string().max(4_000).optional(),
  steps: z.string().max(4_000).optional(),
  expected: z.string().max(2_000).optional(),
  actual: z.string().max(2_000).optional(),
  images: z.array(z.string().trim().min(1).max(200)).max(10).optional(),
  id: z.string().trim().min(1).max(80).optional(),
  status: z.unknown().optional(),
  reason: z.string().trim().max(1_000).optional(),
  /** Anything but `acceptEdits` is ignored, not refused. */
  mode: z.unknown().optional(),
});

const FENCE_RE = new RegExp('```' + RELAY_ACTIONS_FENCE + '[^\\n]*\\n([\\s\\S]*?)\\n?```', 'g');
const OPEN_RE = new RegExp('```' + RELAY_ACTIONS_FENCE + '[^\\n]*(\\n[\\s\\S]*)?$');

/** An in-app path: one leading slash, no scheme, no `//host`, no `..`. */
const safePagePath = (p: string) =>
  /^\/(?!\/)[^\s\\]*$/.test(p) && !p.split(/[/?#]/).includes('..');

/** A workspace-relative file path: no leading slash, no `..`, no backslash. */
const safeFilePath = (p: string) =>
  !p.startsWith('/') && !p.includes('\\') && !p.split('/').includes('..') && !/^\w+:/.test(p);

function toAction(raw: unknown): RelayAction | null {
  const r = RawSchema.safeParse(raw);
  if (!r.success) return null;
  const { kind, label } = r.data;
  switch (kind) {
    case 'reply':
      return r.data.text
        ? {
            kind,
            label,
            text: r.data.text,
            ...(r.data.mode === 'acceptEdits' ? { mode: 'acceptEdits' as const } : {}),
          }
        : null;
    case 'run':
      return r.data.command && !r.data.command.includes('\n')
        ? { kind, label, command: r.data.command }
        : null;
    case 'page':
      return r.data.path && safePagePath(r.data.path) ? { kind, label, path: r.data.path } : null;
    case 'link': {
      const url = r.data.url;
      if (!url) return null;
      try {
        return new URL(url).protocol === 'https:' ? { kind, label, url } : null;
      } catch {
        return null;
      }
    }
    case 'file':
      return r.data.path && safeFilePath(r.data.path)
        ? { kind, label, path: r.data.path, ...(r.data.line ? { line: r.data.line } : {}) }
        : null;
    case 'finding-add': {
      const d = r.data;
      if (!d.title) return null;
      const sev = FindingSeveritySchema.safeParse(d.severity);
      const text = (k: 'description' | 'steps' | 'expected' | 'actual') =>
        d[k]?.trim() ? { [k]: d[k].trim() } : {};
      return {
        kind,
        label,
        title: d.title,
        ...(sev.success ? { severity: sev.data } : {}),
        ...text('description'),
        ...text('steps'),
        ...text('expected'),
        ...text('actual'),
        ...(d.images?.length ? { images: [...new Set(d.images)] } : {}),
      };
    }
    case 'finding-close': {
      const d = r.data;
      // An unknown status is a guess the user must not confirm by accident: the action is dropped.
      if (!d.id || (d.status !== 'wontfix' && d.status !== 'verified')) return null;
      return { kind, label, id: d.id, status: d.status, reason: d.reason ?? '' };
    }
  }
}

/**
 * The actions in an agent reply (from its last ` ```relay-actions ` block) and the reply without the block. A block
 * still being written is hidden and gives no actions. Invalid actions are dropped, duplicates (same label) too, and at
 * most {@link RELAY_ACTIONS_MAX} are kept. Takes `{"actions": [...]}` or a bare list.
 */
export function parseRelayActions(markdown: string): { actions: RelayAction[]; rest: string } {
  const blocks = [...markdown.matchAll(FENCE_RE)];
  let rest = markdown.replace(FENCE_RE, '');
  rest = rest.replace(OPEN_RE, '').trimEnd();
  const last = blocks.at(-1);
  if (!last) return { actions: [], rest };
  let raw: unknown;
  try {
    raw = JSON.parse(last[1]!);
  } catch {
    return { actions: [], rest };
  }
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { actions?: unknown } | null)?.actions)
      ? (raw as { actions: unknown[] }).actions
      : [];
  const seen = new Set<string>();
  const actions: RelayAction[] = [];
  for (const item of list.slice(0, 20)) {
    const a = toAction(item);
    if (!a || seen.has(a.label)) continue;
    seen.add(a.label);
    actions.push(a);
    if (actions.length === RELAY_ACTIONS_MAX) break;
  }
  return { actions, rest };
}

const RISKY_RE =
  /(^|[\s;&|(])(git\s+(push|reset|checkout|switch|clean|rebase|restore|merge|cherry-pick|revert|stash\s+(drop|clear|pop))|git\s+branch\s+.*-[dDfmM]\b|rm|rmdir|mv|sudo|dd|mkfs|chmod|chown|kill|pkill|killall|docker\s+(rm|rmi|system|volume|compose\s+down)|npm\s+publish|pnpm\s+publish|curl|wget)\b/;

/**
 * A command that changes or deletes something hard to undo, reaches the network to send, or chains commands: it asks
 * before it runs. Read-only commands (status, log, diff, analyze, typecheck…) run on a click.
 */
export function isRiskyCommand(command: string): boolean {
  const c = command.trim();
  if (/[;&|><`$]/.test(c)) return true;
  return RISKY_RE.test(c);
}

/** Which of Relay's own buttons an AI action repeats, if any: that one wins while it shows. */
export function builtinIntent(a: RelayAction): 'push' | 'pull' | 'review' | 'test' | null {
  if (a.kind === 'run') {
    if (/^git\s+push\b/.test(a.command)) return 'push';
    if (/^git\s+pull\b/.test(a.command)) return 'pull';
    return null;
  }
  if (a.kind === 'page') {
    if (/^\/review\/[^/]+\/[^/]+\/deck\b/.test(a.path)) return 'review';
    if (/^\/test-bench\b/.test(a.path)) return 'test';
  }
  return null;
}

/** How to write the block, for a prompt. */
export function relayActionsInstruction(): string {
  return `Suggested actions (Relay): when a reply leaves me with clear next steps, end it with one fenced block tagged \`${RELAY_ACTIONS_FENCE}\` holding up to ${RELAY_ACTIONS_MAX} of them as JSON. Relay hides the block and shows each action as a button above my reply box. Suggest only steps that are useful right now, most useful first, with short labels in the language you reply in. Leave the block out when there is no clear next step, and when you end with a question card. When a reply ends by asking me to approve, confirm or choose something (a plan, a fix, one of several options) without a question card, always add the block, with one "reply" action per answer, e.g. {"kind": "reply", "label": "Approve", "text": "Approved, go ahead.", "mode": "acceptEdits"}. Do not suggest pushing, pulling, reviewing the diff or testing on a device: Relay has its own buttons for those. Kinds:
- "reply": text I would send you, e.g. {"kind": "reply", "label": "Fix the warnings too", "text": "Also fix the 90 analyzer warnings.", "mode": "acceptEdits"}. Add "mode": "acceptEdits" when the reply asks you to change files or run commands that change something: Relay then moves a read-only chat to Allow everything before sending it. Leave it out for questions.
- "run": one shell command for me to run in the workspace (no chaining), e.g. {"kind": "run", "label": "Analyze", "command": "dart analyze lib/"}
- "page": a page of Relay by path, e.g. {"kind": "page", "label": "Pipelines", "path": "/pipelines"} (also /mrs, /branches, /board, /builds)
- "link": an https URL, e.g. {"kind": "link", "label": "Pipeline", "url": "https://…"}
- "file": a workspace file, e.g. {"kind": "file", "label": "See the conflict", "path": "lib/x.dart", "line": 42}
Use valid JSON:
\`\`\`${RELAY_ACTIONS_FENCE}
{"actions": [{"kind": "reply", "label": "<short label>", "text": "<message>"}]}
\`\`\``;
}

// ───────────────────────────── queue ─────────────────────────────

/** A reply or command clicked while the agent works: it waits on the server for the turn to end. */
export const QueuedActionSchema = z.object({
  id: z.string().min(1).max(64),
  kind: z.enum(['reply', 'run']),
  label: z.string().max(80),
  /** The reply's text, or the command. */
  body: z.string().min(1).max(4_000),
  /** A reply that needs Allow everything: the session switches to it right before the reply is sent. */
  mode: z.literal('acceptEdits').optional(),
  /** A risky command waits for a confirm even at the turn's end. */
  risky: z.boolean(),
  at: z.number().int(),
});
export type QueuedAction = z.infer<typeof QueuedActionSchema>;

/**
 * Why the queue did not run by itself at the turn's end: the reply asked a question, the turn failed or was stopped,
 * the next command is risky, or a queued command failed.
 */
export const QueueHoldSchema = z.enum(['question', 'failed', 'risky', 'run_failed']);
export type QueueHold = z.infer<typeof QueueHoldSchema>;

export const ActionQueueViewSchema = z.object({
  items: z.array(QueuedActionSchema).max(20),
  held: QueueHoldSchema.nullable(),
  /** The last command the queue ran, for the box to show. */
  last: z
    .object({
      command: z.string(),
      exitCode: z.number().int().nullable(),
      output: z.string(),
      at: z.number().int(),
    })
    .nullable(),
});
export type ActionQueueView = z.infer<typeof ActionQueueViewSchema>;

export const QueueAddBodySchema = z.object({
  kind: z.enum(['reply', 'run']),
  label: z.string().trim().min(1).max(80),
  body: z.string().trim().min(1).max(4_000),
  mode: z.literal('acceptEdits').optional(),
});
