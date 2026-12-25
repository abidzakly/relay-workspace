import { randomBytes } from 'node:crypto';
import {
  AgentModelsSchema,
  KEY_POINTS_MAX,
  KeyPointSchema,
  PLAN_POINTS_MAX,
  PlanPointSchema,
  type AgentModels,
  type KeyPoint,
  type KeyPointSummaryBody,
  type KeyPointTurn,
  type KeyPointsUpdateBody,
  type KeyPointsView,
  type PlanPoint,
} from '@relay/shared';
import { z } from 'zod';
import type { AiService } from '../ai/aiService';

/**
 * A chat's key points (`@relay/shared` keyPoints.ts), kept in a settings row per session (`state.chat-keypoints:<id>`),
 * so no migration is needed. The open chat sends the turns since the last update; this runs `chat-keypoints` over
 * them and the index so far, and keeps the result. Summaries of one point are made on demand and kept with it. The
 * chat's plans, read from the transcript by the browser, are kept in the same row whether key points are on or off.
 */

export interface KeyPointsDeps {
  ai: AiService;
  agentModels: () => AgentModels | undefined;
  getState: <T>(name: string) => T | undefined;
  setState: (name: string, value: unknown) => void;
}

const StoredSchema = z.object({
  enabled: z.boolean().nullable().default(null),
  upTo: z.number().int().min(0).default(0),
  points: z.array(KeyPointSchema).default([]),
  plans: z.array(PlanPointSchema).default([]),
});
type Stored = z.infer<typeof StoredSchema>;

/** What a turn may weigh in a prompt: the developer's words matter most, a long reply is cut in its middle. */
const USER_MAX = 1_500;
const REPLY_MAX = 3_000;
/** The whole batch of turns; the latest are kept when there are more. */
const TURNS_MAX = 40_000;

const rowName = (sessionId: string) => `chat-keypoints:${sessionId}`;
const newId = () => randomBytes(4).toString('hex');
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

function cut(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, max * 0.6)}\n…\n${t.slice(-max * 0.4)}`;
}

/** Turns as prompt text, latest kept within the budget. */
export function turnsText(turns: readonly KeyPointTurn[]): string {
  const parts: string[] = [];
  let size = 0;
  for (const t of [...turns].sort((a, b) => b.n - a.n)) {
    const part = `## Turn ${t.n}\nDeveloper:\n${cut(t.user, USER_MAX)}\n\nAgent:\n${cut(t.reply, REPLY_MAX)}`;
    if (size + part.length > TURNS_MAX && parts.length > 0) break;
    parts.unshift(part);
    size += part.length;
  }
  return parts.join('\n\n');
}

/**
 * The model's new list, with the ids (and summaries) of the points it kept: same kind and title, or the same start.
 * Turns are clamped to the chat; empty titles go.
 */
export function mergePoints(
  old: readonly KeyPoint[],
  next: readonly { kind: KeyPoint['kind']; title: string; turnFrom: number; turnTo: number }[],
  total: number,
): KeyPoint[] {
  const used = new Set<string>();
  const out: KeyPoint[] = [];
  for (const p of next) {
    const title = p.title.trim().replace(/\.$/, '').slice(0, 160);
    if (!title) continue;
    const from = Math.min(Math.max(1, Math.round(p.turnFrom)), total);
    const to = Math.min(Math.max(from, Math.round(p.turnTo)), total);
    const prev =
      old.find((o) => !used.has(o.id) && o.kind === p.kind && norm(o.title) === norm(title)) ??
      old.find((o) => !used.has(o.id) && o.kind === p.kind && o.turnFrom === from);
    const id = prev?.id ?? newId();
    used.add(id);
    // A summary stays while the point has not grown past what it summed up.
    const keep = prev?.summary && prev.summaryTo !== undefined && to <= prev.summaryTo;
    out.push({
      id,
      kind: p.kind,
      title,
      turnFrom: from,
      turnTo: to,
      ...(keep ? { summary: prev.summary, summaryTo: prev.summaryTo } : {}),
    });
    if (out.length >= KEY_POINTS_MAX) break;
  }
  return out;
}

export class KeyPointsService {
  /** Sessions with an update running: a second one waits for the next turn. */
  private readonly busy = new Set<string>();

  constructor(private readonly d: KeyPointsDeps) {}

  private models(): AgentModels {
    return this.d.agentModels() ?? AgentModelsSchema.parse({});
  }

  private read(sessionId: string): Stored {
    const parsed = StoredSchema.safeParse(this.d.getState(rowName(sessionId)) ?? {});
    return parsed.success ? parsed.data : StoredSchema.parse({});
  }

  private write(sessionId: string, s: Stored): void {
    this.d.setState(rowName(sessionId), s);
  }

  view(sessionId: string): KeyPointsView {
    const s = this.read(sessionId);
    const models = this.models();
    const global = models.keyPointsAi;
    return {
      enabled: s.enabled ?? global,
      chat: s.enabled,
      global,
      minTurns: models.keyPointsMinTurns,
      upTo: s.upTo,
      points: s.points,
      plans: s.plans,
    };
  }

  /** The chat's own setting (null: follow Settings → AI). Turning it off keeps the points it has. */
  toggle(sessionId: string, enabled: boolean | null): KeyPointsView {
    this.write(sessionId, { ...this.read(sessionId), enabled });
    return this.view(sessionId);
  }

  /** Reads the new turns into the index. Does nothing while off, for a short chat, or while an update runs. */
  async update(sessionId: string, body: KeyPointsUpdateBody): Promise<KeyPointsView> {
    const view = this.view(sessionId);
    const turns = body.turns.filter((t) => t.n > view.upTo && t.n <= body.total);
    if (
      !view.enabled ||
      body.total < view.minTurns ||
      turns.length === 0 ||
      this.busy.has(sessionId)
    ) {
      return view;
    }
    this.busy.add(sessionId);
    try {
      const current = view.points.map(({ kind, title, turnFrom, turnTo }) => ({
        kind,
        title,
        turnFrom,
        turnTo,
      }));
      const out = await this.d.ai.run('chat-keypoints', {
        points: JSON.stringify(current),
        turns: turnsText(turns),
      });
      const now = this.read(sessionId);
      this.write(sessionId, {
        ...now,
        upTo: Math.max(...turns.map((t) => t.n)),
        points: mergePoints(now.points, out.output.points, body.total),
      });
      return this.view(sessionId);
    } finally {
      this.busy.delete(sessionId);
    }
  }

  /**
   * The chat's plans as the browser read them from the transcript: the whole list replaces the kept one (the latest
   * `PLAN_POINTS_MAX`). Kept whether key points are on or off; written only when something changed.
   */
  setPlans(sessionId: string, plans: readonly PlanPoint[]): KeyPointsView {
    const now = this.read(sessionId);
    const next = plans.slice(-PLAN_POINTS_MAX);
    if (JSON.stringify(now.plans) !== JSON.stringify(next)) {
      this.write(sessionId, { ...now, plans: next });
    }
    return this.view(sessionId);
  }

  /** One point's thread summed up, kept with the point until it grows. Null when the point is gone. */
  async summary(
    sessionId: string,
    pointId: string,
    body: KeyPointSummaryBody,
  ): Promise<{ summary: string; view: KeyPointsView } | null> {
    const point = this.read(sessionId).points.find((p) => p.id === pointId);
    if (!point) return null;
    if (point.summary && point.summaryTo !== undefined && point.turnTo <= point.summaryTo) {
      return { summary: point.summary, view: this.view(sessionId) };
    }
    const turns = body.turns.filter((t) => t.n >= point.turnFrom && t.n <= point.turnTo);
    const out = await this.d.ai.run('chat-topic-summary', {
      title: point.title,
      turns: turnsText(turns.length ? turns : body.turns),
    });
    const summary = out.output.summary.trim().slice(0, 4_000);
    const now = this.read(sessionId);
    this.write(sessionId, {
      ...now,
      points: now.points.map((p) =>
        p.id === pointId ? { ...p, summary, summaryTo: p.turnTo } : p,
      ),
    });
    return { summary, view: this.view(sessionId) };
  }
}
