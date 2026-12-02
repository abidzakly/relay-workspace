import { z } from 'zod';
import { catalogModelLabel } from './agentModels';
import { API_PROVIDERS, type ApiProvider } from './apiProviders';

/**
 * AI templates. Each template has ONE output schema, validated with zod whichever engine
 * produced it (Claude CLI headless on the Mac, or the Anthropic API fallback). Schemas stay structurally simple
 * (objects, strings, enums, arrays) so they also work as structured-output formats; ranges are checked after parsing.
 */

export const AI_TEMPLATES = [
  'triage',
  'quiz-cards',
  'explain-hunk',
  'grade-teachback',
  'request-change',
  'request-change-batch',
  'mr-summary',
  'mr-chat',
  'turn-summary',
  'base-suggest',
  'stack-suggest',
  'explain-thread',
  'explain-thread-chat',
  'commit-message',
  'explain-change-chat',
  'propose-change',
] as const;
export const AiTemplateSchema = z.enum(AI_TEMPLATES);
export type AiTemplate = z.infer<typeof AiTemplateSchema>;

/** Coding agents Relay can drive through their CLI, for one-shot AI answers and for interactive sessions. */
export const AGENT_KINDS = ['claude', 'codex', 'cursor', 'antigravity'] as const;
export const AgentKindSchema = z.enum(AGENT_KINDS);
export type AgentKind = z.infer<typeof AgentKindSchema>;

/**
 * Every agent CLI Relay can ask for a one-shot answer: the session agents plus Hermes, which has no session (its
 * shared gateway keeps the environment of whoever started it, so a plan turn cannot be kept from writing).
 */
export const CLI_KINDS = [...AGENT_KINDS, 'hermes'] as const;
export const CliKindSchema = z.enum(CLI_KINDS);
export type CliKind = z.infer<typeof CliKindSchema>;

/**
 * A model id as Settings stores it. Wider than the CLIs' own ids: Hermes models read `provider:vendor/model:tag`
 * (e.g. `nous:upstage/solar-mini4:free`). Each runner checks the shape its CLI takes.
 */
export const MODEL_ID_RE = /^[a-z0-9][a-z0-9._:/@+-]{0,159}$/i;

export const AI_ENGINES = [
  'claude_cli',
  'anthropic_api',
  'cursor_cli',
  'antigravity_cli',
  'codex_cli',
  'zai_api',
  'deepseek_api',
  'compat_api',
  'hermes_cli',
] as const;
export type AiEngine = (typeof AI_ENGINES)[number];
export const AiEngineSchema = z.enum(AI_ENGINES);

/**
 * The order engines are tried in when a feature has no engine of its own, and the order Settings shows them in.
 * The Anthropic API is always last: it costs money per call, the CLIs run on the user's own plans.
 */
export const ENGINE_ORDER: readonly AiEngine[] = [
  'claude_cli',
  'codex_cli',
  'cursor_cli',
  'antigravity_cli',
  'hermes_cli',
  'anthropic_api',
  'zai_api',
  'deepseek_api',
  'compat_api',
];

/**
 * The user's fallback chain (Settings > AI): the order engines are tried in, and the ones switched off. Engines not
 * in `order` (new ones, or an empty setting) follow in `ENGINE_ORDER`. An unavailable engine is skipped either way.
 */
export const AiChainSchema = z.object({
  order: z.array(AiEngineSchema).default([]),
  off: z.array(AiEngineSchema).default([]),
});
export type AiChain = z.infer<typeof AiChainSchema>;

/** Every engine once, in the user's order, then the rest in `ENGINE_ORDER`. */
export function resolveEngineOrder(chain: Pick<AiChain, 'order'> | undefined): AiEngine[] {
  const out: AiEngine[] = [];
  for (const e of [...(chain?.order ?? []), ...ENGINE_ORDER]) {
    if ((AI_ENGINES as readonly string[]).includes(e) && !out.includes(e)) out.push(e);
  }
  return out;
}

/** One engine's place in the chain, as `GET /api/ai/engines` reports it (in the resolved order). */
export interface AiEngineInfo {
  engine: AiEngine;
  /** Installed and logged in (a CLI), or a key is set (an API). */
  available: boolean;
  /** Why it is not available, e.g. "agy --version failed". */
  reason: string | null;
  /** Switched on in Settings. */
  on: boolean;
}

/** The API provider behind an `*_api` engine; null for a CLI. */
export function apiProviderOf(engine: AiEngine): ApiProvider | null {
  const p = engine.endsWith('_api') ? engine.slice(0, -'_api'.length) : '';
  return (API_PROVIDERS as readonly string[]).includes(p) ? (p as ApiProvider) : null;
}

/** The CLI engine of an agent: `claude` gives `claude_cli`. */
export const engineOf = (kind: CliKind): AiEngine => `${kind}_cli`;

/** The agent behind a CLI engine; `null` for the Anthropic API. */
export function kindOf(engine: AiEngine): CliKind | null {
  const kind = engine.endsWith('_cli') ? engine.slice(0, -'_cli'.length) : '';
  return (CLI_KINDS as readonly string[]).includes(kind) ? (kind as CliKind) : null;
}

/** What each agent supports, so code asks `ENGINE_CAPS[kind].mcp` instead of `kind === 'claude'`. */
export interface EngineCaps {
  /** Takes a thinking effort (`--effort` or an equivalent). */
  effort: boolean;
  /** Sessions get Relay's MCP tools (Postrack, Figma). */
  mcp: boolean;
  /** A running session can switch model between turns. */
  liveModelSwitch: boolean;
  /** Sessions plan first and wait for Approve before they edit. */
  planApproval: boolean;
  /** An answer it gave as a fallback (not chosen in Settings) is cached like one from the first engine. */
  cacheAsFallback: boolean;
  /** Image attachments go to the agent as images, not only as file paths. */
  images: boolean;
}
export const ENGINE_CAPS: Readonly<Record<CliKind, EngineCaps>> = {
  hermes: {
    effort: true,
    mcp: false,
    liveModelSwitch: false,
    planApproval: false,
    cacheAsFallback: false,
    images: true,
  },
  claude: {
    effort: true,
    mcp: true,
    liveModelSwitch: true,
    planApproval: true,
    cacheAsFallback: true,
    images: false,
  },
  codex: {
    effort: true,
    mcp: true,
    liveModelSwitch: false,
    planApproval: true,
    cacheAsFallback: false,
    images: true,
  },
  cursor: {
    effort: false,
    mcp: false,
    liveModelSwitch: false,
    planApproval: true,
    cacheAsFallback: false,
    images: false,
  },
  antigravity: {
    effort: true,
    mcp: true,
    liveModelSwitch: false,
    planApproval: true,
    cacheAsFallback: false,
    images: false,
  },
};

/** Settings keys for the per-feature agent/model choice: `default` plus one per template. */
export const AI_MODEL_KEYS = ['default', ...AI_TEMPLATES] as const;
export type AiModelKey = (typeof AI_MODEL_KEYS)[number];
export const AiModelChoiceSchema = z.object({
  /** Preferred agent (tried first); unset = automatic, in `ENGINE_ORDER`. */
  engine: AiEngineSchema.optional(),
  /** Model id for that agent; unset = built-in default. */
  model: z.string().regex(MODEL_ID_RE).optional(),
  /** Engines with `ENGINE_CAPS[kind].effort` (and the API): thinking effort; unset = by tier (low for quick answers, medium otherwise). */
  effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional(),
});
export type AiModelChoice = z.infer<typeof AiModelChoiceSchema>;
export const AiModelsSchema = z.partialRecord(z.enum(AI_MODEL_KEYS), AiModelChoiceSchema);
export type AiModels = z.infer<typeof AiModelsSchema>;

export const AGENT_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export const AgentEffortSchema = z.enum(AGENT_EFFORTS);
export type AgentEffort = z.infer<typeof AgentEffortSchema>;

const AgentModelIdSchema = z.string().regex(/^[a-z0-9.-]{1,64}$/i);

/**
 * Models of interactive agent sessions. A Claude session plans on `planModel` and switches to `execModel` +
 * `execEffort` when the user approves the plan. Cursor keeps `cursorModel` (no approval channel to hook).
 */
export const AgentModelsSchema = z.object({
  planModel: AgentModelIdSchema.default('claude-opus-5-5'),
  execModel: AgentModelIdSchema.default('claude-sonnet-5-5'),
  execEffort: AgentEffortSchema.default('medium'),
  /** On Approve: `ask` offers the execution model next to "keep the plan model"; `auto` switches silently. */
  execSwitch: z.enum(['ask', 'auto']).default('ask'),
  /**
   * Claude, while planning: `ask` shows each permission ask (Allow / Deny); `allow` allows them all, like after an
   * approved plan. The plan itself and the agent's questions are always asked.
   */
  planPermissions: z.enum(['ask', 'allow']).default('ask'),
  cursorModel: AgentModelIdSchema.default('composer-2.5-fast'),
  /** Codex session model; unset = the CLI's own default (the list comes from the Codex login). */
  codexModel: AgentModelIdSchema.optional(),
  /** Antigravity session model; unset = the CLI's own default (its model list changes, so none is pinned here). */
  antigravityModel: AgentModelIdSchema.optional(),
});
export type AgentModels = z.infer<typeof AgentModelsSchema>;

/** Models the session pickers offer, per interactive agent (a custom id can still be set in Settings). */
export const AGENT_MODEL_CHOICES = {
  claude: [
    { id: 'claude-opus-5-5', label: 'Opus 5.5' },
    { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
    { id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
  ],
  cursor: [
    { id: 'composer-2.5-fast', label: 'Composer 2.5 Fast' },
    { id: 'auto', label: 'Auto' },
  ],
  /** Filled at run time (Codex's model cache, `agy models`); an empty list means "the CLI's default". */
  codex: [],
  antigravity: [],
} as const satisfies Record<AgentKind, readonly { id: string; label: string }[]>;

/** Which agent and model produced an AI answer, shown next to the answer. */
export const AiGeneratedBySchema = z.object({
  engine: AiEngineSchema,
  model: z.string(),
  /** Set when the chosen model was refused (not in the plan, unknown id) and the default answered instead. */
  fallbackFrom: z.string().optional(),
});
export type AiGeneratedBy = z.infer<typeof AiGeneratedBySchema>;

export const ENGINE_LABELS: Readonly<Record<AiEngine, string>> = {
  claude_cli: 'Claude Code',
  anthropic_api: 'Anthropic API',
  cursor_cli: 'Cursor',
  antigravity_cli: 'Antigravity',
  codex_cli: 'Codex',
  hermes_cli: 'Hermes',
  zai_api: 'GLM (Z.ai)',
  deepseek_api: 'DeepSeek',
  compat_api: 'Custom API',
};
/** Agent names for pickers: "Claude", "Cursor", "Antigravity". */
export const AGENT_LABELS: Readonly<Record<CliKind, string>> = {
  hermes: 'Hermes',
  claude: 'Claude',
  codex: 'Codex',
  cursor: 'Cursor',
  antigravity: 'Antigravity',
};
const MODEL_LABELS: Readonly<Record<string, string>> = {
  'claude-opus-5-5': 'Opus 5.5',
  'claude-sonnet-5-5': 'Sonnet 5.5',
  'claude-haiku-5-5': 'Haiku 5.5',
  'composer-2.5-fast': 'Composer 2.5 Fast',
};

/** "Sonnet 5.5" for a known model id (any id in the model catalog), else the id. */
export const agentModelLabel = (id: string): string =>
  MODEL_LABELS[id] ?? catalogModelLabel(id) ?? id;

/** e.g. "Cursor · Composer 2.5 Fast". An unlisted model shows its id. */
export function aiGeneratedByLabel(by: AiGeneratedBy): string {
  return `${ENGINE_LABELS[by.engine]} · ${agentModelLabel(by.model)}`;
}

export const HUNK_TIERS = ['trivial', 'normal', 'critical'] as const;
export const HunkTierSchema = z.enum(HUNK_TIERS);
export type HunkTier = z.infer<typeof HunkTierSchema>;

export const TriageOutputSchema = z.object({
  hunks: z.array(
    z.object({
      id: z.string(),
      tier: HunkTierSchema,
      reason: z.string(),
      /** e.g. "import/format", "generated", "logic". */
      group: z.string(),
    }),
  ),
});
export type TriageOutput = z.infer<typeof TriageOutputSchema>;

export const QUIZ_KINDS = ['predict', 'why', 'spot'] as const;
export const QuizCardSchema = z.object({
  hunkId: z.string(),
  file: z.string(),
  kind: z.enum(QUIZ_KINDS),
  question: z.string(),
  /** Empty = teach-back (free text answer graded by `grade-teachback`). */
  choices: z.array(z.string()),
  /** For multiple choice: the exact correct choice; for teach-back: the reference answer. */
  answer: z.string(),
  explanation: z.string(),
});
export type QuizCard = z.infer<typeof QuizCardSchema>;
export const QuizCardsOutputSchema = z.object({ cards: z.array(QuizCardSchema) });
export type QuizCardsOutput = z.infer<typeof QuizCardsOutputSchema>;

export const ExplainHunkOutputSchema = z.object({
  tldr: z.string(),
  detail: z.string(),
  risks: z.array(z.string()),
});
export type ExplainHunkOutput = z.infer<typeof ExplainHunkOutputSchema>;

export const GradeTeachbackOutputSchema = z.object({
  /** 0–3 (checked after parsing). */
  score: z.number().int(),
  missed: z.string(),
  correction: z.string(),
});
export type GradeTeachbackOutput = z.infer<typeof GradeTeachbackOutputSchema>;

export const RequestChangeOutputSchema = z.object({ prompt: z.string() });
export type RequestChangeOutput = z.infer<typeof RequestChangeOutputSchema>;

export const MrSummaryOutputSchema = z.object({
  summary: z.string(),
  bullets: z.array(z.string()),
  risks: z.array(z.string()),
});
export type MrSummaryOutput = z.infer<typeof MrSummaryOutputSchema>;
export const MrSummaryResultSchema = MrSummaryOutputSchema.extend({
  generatedBy: AiGeneratedBySchema,
});
export type MrSummaryResult = z.infer<typeof MrSummaryResultSchema>;

export const MrChatOutputSchema = z.object({ answer: z.string() });
export type MrChatOutput = z.infer<typeof MrChatOutputSchema>;
export const MrChatResultSchema = MrChatOutputSchema.extend({ generatedBy: AiGeneratedBySchema });

/**
 * Code Review "Explain": the first turn fills the brief (tldr + the four lists) and leaves `answer` empty; a follow-up
 * fills `answer` and leaves the brief empty. `followUps` = 2-3 short questions the reviewer may ask next.
 */
export const ExplainChangeOutputSchema = z.object({
  tldr: z.string(),
  changed: z.array(z.string()),
  why: z.array(z.string()),
  effects: z.array(z.string()),
  checks: z.array(z.string()),
  answer: z.string(),
  followUps: z.array(z.string()),
});
export type ExplainChangeOutput = z.infer<typeof ExplainChangeOutputSchema>;
export type MrChatResult = z.infer<typeof MrChatResultSchema>;

export const TurnSummaryOutputSchema = z.object({
  headline: z.string(),
  files: z.array(z.string()),
});
export type TurnSummaryOutput = z.infer<typeof TurnSummaryOutputSchema>;

export const BaseSuggestOutputSchema = z.object({ base: z.string(), reason: z.string() });
export type BaseSuggestOutput = z.infer<typeof BaseSuggestOutputSchema>;
export const BaseSuggestResultSchema = BaseSuggestOutputSchema.extend({
  /** Null when there was only one candidate, so no AI ran. */
  generatedBy: AiGeneratedBySchema.nullable(),
});
export type BaseSuggestResult = z.infer<typeof BaseSuggestResultSchema>;

/** Bulk start: which cards build on which (child starts from its parent's branch once that is pushed). */
export const StackSuggestOutputSchema = z.object({
  links: z.array(
    z.object({
      cardId: z.string(),
      afterCardId: z.string(),
      reason: z.string(),
      confidence: z.enum(['high', 'medium', 'low']),
    }),
  ),
  summary: z.string(),
});
export type StackSuggestOutput = z.infer<typeof StackSuggestOutputSchema>;
export type StackSuggestLink = StackSuggestOutput['links'][number];
export const StackSuggestResultSchema = StackSuggestOutputSchema.extend({
  generatedBy: AiGeneratedBySchema,
  /** Cards whose Notion content could not be read: judged on their title alone. */
  unread: z.array(z.string()),
});
export type StackSuggestResult = z.infer<typeof StackSuggestResultSchema>;

/** A reviewer's thread checked against what the MR changes: is the point valid, and what to tell the reviewer. */
export const ExplainThreadOutputSchema = z.object({
  verdict: z.enum(['valid', 'partly', 'addressed', 'mismatch', 'unclear']),
  summary: z.string(),
  whatChanged: z.string(),
  suggestedReply: z.string(),
});
export type ExplainThreadOutput = z.infer<typeof ExplainThreadOutputSchema>;
export const ExplainThreadResultSchema = ExplainThreadOutputSchema.extend({
  generatedBy: AiGeneratedBySchema,
});
export type ExplainThreadResult = z.infer<typeof ExplainThreadResultSchema>;

/** A follow-up question on a reviewer's thread, after "Explain": a plain answer that continues the conversation. */
export const ExplainThreadChatOutputSchema = z.object({ answer: z.string() });
export type ExplainThreadChatOutput = z.infer<typeof ExplainThreadChatOutputSchema>;
export const ExplainThreadChatResultSchema = ExplainThreadChatOutputSchema.extend({
  generatedBy: AiGeneratedBySchema,
});
export type ExplainThreadChatResult = z.infer<typeof ExplainThreadChatResultSchema>;

/** A commit message for the uncommitted changes in a workspace ("smart commit" on Create MR). */
export const CommitMessageOutputSchema = z.object({ message: z.string() });
export type CommitMessageOutput = z.infer<typeof CommitMessageOutputSchema>;
export const CommitMessageResultSchema = CommitMessageOutputSchema.extend({
  generatedBy: AiGeneratedBySchema,
});
export type CommitMessageResult = z.infer<typeof CommitMessageResultSchema>;

export const AI_OUTPUT_SCHEMAS = {
  triage: TriageOutputSchema,
  'quiz-cards': QuizCardsOutputSchema,
  'explain-hunk': ExplainHunkOutputSchema,
  'grade-teachback': GradeTeachbackOutputSchema,
  'request-change': RequestChangeOutputSchema,
  'request-change-batch': RequestChangeOutputSchema,
  'mr-summary': MrSummaryOutputSchema,
  'mr-chat': MrChatOutputSchema,
  'turn-summary': TurnSummaryOutputSchema,
  'base-suggest': BaseSuggestOutputSchema,
  'stack-suggest': StackSuggestOutputSchema,
  'explain-thread': ExplainThreadOutputSchema,
  'explain-thread-chat': ExplainThreadChatOutputSchema,
  'commit-message': CommitMessageOutputSchema,
  'explain-change-chat': ExplainChangeOutputSchema,
  'propose-change': RequestChangeOutputSchema,
} as const satisfies Record<AiTemplate, z.ZodType>;
export type AiOutput<T extends AiTemplate> = z.infer<(typeof AI_OUTPUT_SCHEMAS)[T]>;

/** Range checks the structured-output schemas leave out. Returns a reason, or null when fine. */
export function aiOutputProblem(template: AiTemplate, out: unknown): string | null {
  if (template === 'grade-teachback') {
    const s = (out as GradeTeachbackOutput).score;
    if (s < 0 || s > 3) return 'score must be 0–3';
  }
  if (template === 'mr-chat' && !(out as MrChatOutput).answer.trim()) return 'the answer is empty';
  if (template === 'explain-thread-chat' && !(out as ExplainThreadChatOutput).answer.trim()) {
    return 'the answer is empty';
  }
  if (template === 'explain-change-chat') {
    const o = out as ExplainChangeOutput;
    if (!o.answer.trim() && !o.tldr.trim()) return 'the explanation is empty';
  }
  if (template === 'propose-change' && !(out as RequestChangeOutput).prompt.trim()) {
    return 'the prompt is empty';
  }
  if (template === 'commit-message' && !(out as CommitMessageOutput).message.trim()) {
    return 'the message is empty';
  }
  if (template === 'quiz-cards') {
    for (const c of (out as QuizCardsOutput).cards) {
      if (c.choices.length > 0 && !c.choices.includes(c.answer))
        return 'answer is not one of the choices';
    }
  }
  return null;
}

export const AiEngineStatusSchema = z.object({
  /** Which engine answers now (`none` = AI features are off). */
  engine: z.enum([...AI_ENGINES, 'none']),
  reason: z.string().nullable(),
});
export type AiEngineStatus = z.infer<typeof AiEngineStatusSchema>;
