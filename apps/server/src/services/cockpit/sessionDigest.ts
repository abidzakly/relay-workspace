import { grillOf, type KeyPointTurn, type PlanPoint } from '@relay/shared';
import { z } from 'zod';
import type { AiService } from '../ai/aiService';
import type { SessionView } from './sessionService';
import { turnsText } from './keyPoints';

/**
 * The digest of a session another message `@session:`-mentions: a header (what it is, where it stands), its latest
 * plan with the decisions made before it (kept by key points, no AI), and an AI summary of the whole conversation.
 * The summary is kept in a settings row per session (`state.session-digest:<id>`) with the turn count it covers, so
 * mentioning the same session again costs nothing until it has new turns.
 */

export interface SessionDigestDeps {
  ai: Pick<AiService, 'run'>;
  /** The session's event log (ndjson), as the host replays it. */
  readLog: (id: string) => Promise<string>;
  /** The session's plans, as key points keep them (oldest first). */
  plans: (id: string) => readonly PlanPoint[];
  getState: <T>(name: string) => T | undefined;
  setState: (name: string, value: unknown) => void;
  now?: () => number;
}

const StoredSchema = z.object({
  turns: z.number().int().min(0),
  summary: z.string(),
  at: z.number(),
});
type Stored = z.infer<typeof StoredSchema>;

const rowName = (id: string) => `session-digest:${id}`;
const USER_MAX = 8_000;
const REPLY_MAX = 16_000;
const PLAN_MAX = 8_000;
const DECISIONS_MAX = 12;

/** The conversation's turns from its event log: each message of the user opens one, the agent's text is its reply. */
export function turnsOfLog(log: string): KeyPointTurn[] {
  const turns: KeyPointTurn[] = [];
  for (const line of log.split('\n')) {
    if (!line.startsWith('{')) continue;
    let e: { k?: unknown; text?: unknown };
    try {
      e = JSON.parse(line) as typeof e;
    } catch {
      continue;
    }
    if (typeof e.text !== 'string' || !e.text) continue;
    if (e.k === 'user') {
      turns.push({ n: turns.length + 1, user: grillOf(e.text).text.slice(0, USER_MAX), reply: '' });
    } else if (e.k === 'text') {
      const last = turns.at(-1);
      if (!last) continue;
      const reply = last.reply ? `${last.reply}\n\n${e.text}` : e.text;
      last.reply = reply.length > REPLY_MAX ? reply.slice(-REPLY_MAX) : reply;
    }
  }
  return turns;
}

/** One word for where a session stands; the same rule as the web's session chip. */
export function digestState(s: SessionView): string {
  if (s.state === 'exited') return 'paused';
  if (s.waiting && s.asking === false) return 'done (turn finished)';
  if (s.waiting) return 'waiting for the user';
  return s.state === 'running' ? 'working' : 'idle';
}

export function digestMarkdown(o: {
  session: SessionView;
  workspace: string | null;
  turns: number;
  plan: PlanPoint | null;
  summary: string | null;
  summaryNote?: string;
  at: number;
}): string {
  const s = o.session;
  const lines = [
    `# Relay session: ${s.title || 'untitled'}`,
    '',
    `- Kind: ${s.chat ? `chat (${s.kind})` : `${s.kind} agent session`}`,
    `- State: ${digestState(s)}`,
    ...(o.workspace ? [`- Workspace: ${o.workspace}`] : []),
    ...(s.chat?.dir ? [`- Folder: ${s.chat.dir}`] : []),
    ...(s.cardId ? [`- Board card id: ${s.cardId}`] : []),
    ...(s.mr ? [`- MR: !${s.mr.iid} ${s.mr.title} (${s.mr.repoId})`] : []),
    `- Started: ${new Date(s.startedAt).toISOString()}`,
    `- Turns: ${o.turns} (this digest as of ${new Date(o.at).toISOString()})`,
    '',
  ];
  if (o.plan) {
    lines.push(`## Latest plan (${o.plan.status}): ${o.plan.title}`, '');
    if (o.plan.decisions.length > 0) {
      lines.push('Decisions made before it:');
      for (const d of o.plan.decisions.slice(-DECISIONS_MAX))
        lines.push(`- ${d.question.replace(/\s+/g, ' ')} → ${d.answer.replace(/\s+/g, ' ')}`);
      lines.push('');
    }
    const text = o.plan.text.trim();
    lines.push(text.length > PLAN_MAX ? `${text.slice(0, PLAN_MAX)}\n…` : text, '');
  }
  lines.push('## Summary of the whole conversation', '');
  lines.push(o.summary?.trim() || o.summaryNote || 'No turns yet.');
  return `${lines.join('\n').trim()}\n`;
}

export class SessionDigestService {
  /** One summary at a time per session: a second mention waits for the first. */
  private readonly running = new Map<string, Promise<Stored | null>>();

  constructor(private readonly d: SessionDigestDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  private cached(id: string): Stored | null {
    const p = StoredSchema.safeParse(this.d.getState(rowName(id)));
    return p.success ? p.data : null;
  }

  /** The summary for `turns`: the kept one when it covers the same turns, else a new one (kept). */
  private async summary(s: SessionView, turns: readonly KeyPointTurn[]): Promise<Stored | null> {
    const kept = this.cached(s.id);
    if (kept && kept.turns === turns.length) return kept;
    if (turns.length === 0) return { turns: 0, summary: '', at: this.now() };
    const inflight = this.running.get(s.id);
    if (inflight) return inflight;
    const job = (async () => {
      const out = await this.d.ai.run('session-digest', {
        title: s.title || 'untitled',
        turns: turnsText(turns),
      });
      const next: Stored = {
        turns: turns.length,
        summary: out.output.summary.trim().slice(0, 6_000),
        at: this.now(),
      };
      this.d.setState(rowName(s.id), next);
      return next;
    })().finally(() => this.running.delete(s.id));
    this.running.set(s.id, job);
    return job;
  }

  /** The digest of `s` as markdown. An AI failure still gives the header and the plan, and says why there is no summary. */
  async digest(s: SessionView, workspace: string | null): Promise<string> {
    const turns = turnsOfLog(await this.d.readLog(s.id).catch(() => ''));
    const plan = this.d.plans(s.id).at(-1) ?? null;
    let stored: Stored | null = null;
    let note: string | undefined;
    try {
      stored = await this.summary(s, turns);
    } catch (e) {
      const kept = this.cached(s.id);
      if (kept) {
        stored = kept;
      } else {
        note = `The summary could not be made (${(e as Error).message}). Ask the user, or read what the plan above says.`;
      }
    }
    const old = stored && stored.turns < turns.length;
    return digestMarkdown({
      session: s,
      workspace,
      turns: turns.length,
      plan,
      summary: stored?.summary
        ? old
          ? `${stored.summary}\n\n(This summary covers the first ${stored.turns} turns; the session has moved on since.)`
          : stored.summary
        : null,
      ...(note ? { summaryNote: note } : {}),
      at: stored?.at ?? this.now(),
    });
  }
}
