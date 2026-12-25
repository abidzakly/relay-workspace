import { z } from 'zod';
import { KeyPointKindSchema } from './ai';

/**
 * A chat's key points: the topics, decisions, open items and findings worth coming back to, each with the turns it
 * spans, so the chat can jump there, sum it up or carry on with it. Built by the `chat-keypoints` AI template after a
 * turn, once a chat has the turns set in Settings → AI (`keyPointsMinTurns`). The browser sends the new turns (it holds
 * the transcript); the server keeps the index per session.
 *
 * Next to the AI's index, a chat keeps its plans (`PlanPoint`): every plan the agent proposed, read straight from the
 * transcript (no AI), with its outcome, earlier versions and the questions answered before it.
 */

export { KEY_POINT_KINDS, type KeyPointKind } from './ai';

/** Chats shorter than this have nothing to index, unless Settings → AI says otherwise. */
export const KEY_POINTS_MIN_TURNS_DEFAULT = 1;
export const KEY_POINTS_MIN_TURNS_MAX = 10;
/** The most plans a chat keeps (the latest), the longest plan text kept, the earlier versions kept per plan. */
export const PLAN_POINTS_MAX = 20;
export const PLAN_TEXT_MAX = 40_000;
export const PLAN_VERSIONS_MAX = 10;
export const PLAN_DECISIONS_MAX = 40;
/** The most key points a chat keeps. */
export const KEY_POINTS_MAX = 14;

export const KeyPointSchema = z.object({
  id: z.string().regex(/^[a-z0-9]{4,16}$/),
  kind: KeyPointKindSchema,
  title: z.string().min(1).max(160),
  turnFrom: z.number().int().min(1),
  turnTo: z.number().int().min(1),
  /** The thread summed up (markdown), once asked; dropped when the point grows past `summaryTo`. */
  summary: z.string().max(4000).optional(),
  summaryTo: z.number().int().min(1).optional(),
});
export type KeyPoint = z.infer<typeof KeyPointSchema>;

/** Where a plan stands: its latest version's answer (`draft`: waiting for one). */
export const PLAN_STATUSES = ['draft', 'approved', 'revised', 'rejected', 'cancelled'] as const;
export const PlanStatusSchema = z.enum(PLAN_STATUSES);
export type PlanStatus = z.infer<typeof PlanStatusSchema>;

/** An earlier version of a plan: sent back with a note, rejected, or dropped. */
export const PlanVersionSchema = z.object({
  askId: z.string().min(1).max(200),
  turn: z.number().int().min(1),
  status: PlanStatusSchema,
  text: z.string().max(PLAN_TEXT_MAX),
});
export type PlanVersion = z.infer<typeof PlanVersionSchema>;

/** A question the agent asked before the plan, with the answer picked. */
export const PlanDecisionSchema = z.object({
  question: z.string().min(1).max(2000),
  answer: z.string().max(4000),
});
export type PlanDecision = z.infer<typeof PlanDecisionSchema>;

/**
 * One plan of a chat: its versions until one was approved (a plan after an approved one is a new point). `text` is the
 * latest version; `versions` the earlier ones, oldest first.
 */
export const PlanPointSchema = z.object({
  /** The first version's ask id. */
  id: z.string().min(1).max(200),
  title: z.string().min(1).max(160),
  status: PlanStatusSchema,
  turnFrom: z.number().int().min(1),
  turnTo: z.number().int().min(1),
  text: z.string().max(PLAN_TEXT_MAX),
  versions: z.array(PlanVersionSchema).max(PLAN_VERSIONS_MAX),
  decisions: z.array(PlanDecisionSchema).max(PLAN_DECISIONS_MAX),
});
export type PlanPoint = z.infer<typeof PlanPointSchema>;

/** A chat's key points as the page sees them. */
export const KeyPointsViewSchema = z.object({
  /** Whether key points are kept for this chat: its own setting, else the global one. */
  enabled: z.boolean(),
  /** The chat's own setting; null follows Settings → AI. */
  chat: z.boolean().nullable(),
  /** The global setting (Settings → AI). */
  global: z.boolean(),
  /** The turns a chat needs before the AI indexes it (Settings → AI). */
  minTurns: z.number().int().min(1),
  /** The last turn read into the index (0: none yet). */
  upTo: z.number().int().min(0),
  points: z.array(KeyPointSchema),
  /** The chat's plans, kept whether key points are on or off. */
  plans: z.array(PlanPointSchema),
});
export type KeyPointsView = z.infer<typeof KeyPointsViewSchema>;

/** One turn as sent for indexing: the developer's message and the agent's reply, both cut short. */
export const KeyPointTurnSchema = z.object({
  n: z.number().int().min(1),
  user: z.string().max(8000),
  reply: z.string().max(16000),
});
export type KeyPointTurn = z.infer<typeof KeyPointTurnSchema>;

export const KeyPointsUpdateBodySchema = z
  .object({
    /** The turns since `upTo` (the latest ones when there are many). */
    turns: z.array(KeyPointTurnSchema).min(1).max(60),
    /** How many turns the chat has. */
    total: z.number().int().min(1),
  })
  .strict();
export type KeyPointsUpdateBody = z.infer<typeof KeyPointsUpdateBodySchema>;

export const KeyPointSummaryBodySchema = z
  .object({ turns: z.array(KeyPointTurnSchema).min(1).max(60) })
  .strict();
export type KeyPointSummaryBody = z.infer<typeof KeyPointSummaryBodySchema>;

export const KeyPointsToggleBodySchema = z.object({ enabled: z.boolean().nullable() }).strict();

/** The chat's plans as the browser read them from the transcript (the whole list, replacing the kept one). */
export const KeyPointsPlansBodySchema = z
  .object({ plans: z.array(PlanPointSchema).max(PLAN_POINTS_MAX) })
  .strict();
export type KeyPointsPlansBody = z.infer<typeof KeyPointsPlansBodySchema>;
