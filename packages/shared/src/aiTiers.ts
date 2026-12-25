import { z } from 'zod';
import {
  AI_ENGINES,
  AgentEffortSchema,
  AiTemplateSchema,
  MODEL_ID_RE,
  type AgentEffort,
  type AiEngine,
  type AiTemplate,
} from './ai';

/**
 * AI feature tiers (Settings > AI engines). Every feature sits in one tier, and the user sets a model and effort per
 * tier and agent once, instead of per feature. Whichever engine answers (the first one, or a fallback after a usage
 * limit) uses the user's choice for that tier, else its built-in default.
 */

export const AI_FEATURE_TIERS = ['light', 'medium', 'heavy'] as const;
export const AiFeatureTierSchema = z.enum(AI_FEATURE_TIERS);
export type AiFeatureTier = z.infer<typeof AiFeatureTierSchema>;

/**
 * The tier of each feature until the user moves it. Light answers fast (Haiku, low effort), Medium is the deeper one
 * (Opus, medium effort). Heavy starts empty: its built-in default is Medium's, so nothing changes until the user moves
 * a feature there and gives the tier its own model or effort.
 */
export const DEFAULT_FEATURE_TIER: Readonly<Record<AiTemplate, AiFeatureTier>> = {
  triage: 'light',
  'turn-summary': 'light',
  'chat-title': 'light',
  'mode-suggest': 'light',
  'chat-keypoints': 'light',
  'chat-topic-summary': 'light',
  'session-digest': 'light',
  'quiz-cards': 'light',
  'explain-hunk': 'light',
  'grade-teachback': 'light',
  'request-change': 'medium',
  'request-change-batch': 'medium',
  'mr-summary': 'light',
  'mr-chat': 'light',
  'base-suggest': 'light',
  'stack-suggest': 'medium',
  'mr-order': 'medium',
  'explain-thread': 'medium',
  'explain-thread-chat': 'light',
  'build-diagnose': 'medium',
  'build-diagnose-chat': 'light',
  'build-resolve-conflict': 'medium',
  'build-fix-edits': 'medium',
  'test-log-finding': 'light',
  'meeting-import': 'medium',
  'meeting-quick': 'light',
  'meeting-agenda': 'light',
  'meeting-message': 'light',
  'meeting-brief': 'light',
  'meeting-followup': 'medium',
  'meeting-day': 'light',
  'commit-message': 'light',
  'explain-change-chat': 'light',
  'propose-change': 'medium',
};

/** Features Settings suggests for Heavy: their answer drives an agent's edits, or weighs many changes at once. */
export const HEAVY_SUGGESTED = [
  'propose-change',
  'request-change-batch',
  'stack-suggest',
] as const satisfies readonly AiTemplate[];

/** A tier's model and effort for one engine. Unset = the engine's built-in default. */
export const AiTierPrefSchema = z.object({
  model: z.string().regex(MODEL_ID_RE).optional(),
  effort: AgentEffortSchema.optional(),
});
export type AiTierPref = z.infer<typeof AiTierPrefSchema>;

export const AiTiersSchema = z.object({
  /** Features the user moved out of their default tier. */
  featureTier: z.partialRecord(AiTemplateSchema, AiFeatureTierSchema).default({}),
  /** Model and effort per tier and engine. */
  prefs: z
    .partialRecord(AiFeatureTierSchema, z.partialRecord(z.enum(AI_ENGINES), AiTierPrefSchema))
    .default({}),
});
export type AiTiers = z.infer<typeof AiTiersSchema>;

/** The tier a feature runs in now. */
export function featureTierOf(tiers: AiTiers | undefined, template: AiTemplate): AiFeatureTier {
  return tiers?.featureTier[template] ?? DEFAULT_FEATURE_TIER[template];
}

/**
 * The user's model and effort for an engine in a tier. The Anthropic API answers on Claude models, so with nothing set
 * for it, it takes the Claude CLI's choice.
 */
export function tierPref(
  tiers: AiTiers | undefined,
  tier: AiFeatureTier,
  engine: AiEngine,
): { model?: string; effort?: AgentEffort } {
  const row = tiers?.prefs[tier];
  const own = row?.[engine];
  if (engine === 'anthropic_api' && !own?.model && !own?.effort) return row?.claude_cli ?? {};
  return own ?? {};
}
