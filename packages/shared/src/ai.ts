import { z } from 'zod';
import { catalogModelLabel } from './agentModels';
import { API_PROVIDERS, type ApiProvider } from './apiProviders';
import { ChatFilesSchema } from './chatFiles';
import {
  BUILD_DIAGNOSE_LIMITS,
  BuildChatOutputSchema,
  BuildDiagnoseOutputSchema,
  BuildFixEditsOutputSchema,
  BuildResolveConflictOutputSchema,
  BUILD_FIX_LIMITS,
  type BuildFixEditsOutput,
  type BuildResolveConflictOutput,
  type BuildChatOutput,
  type BuildDiagnoseOutput,
} from './buildAi';
import { LogFindingDraftSchema, type LogFindingDraft } from './logErrors';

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
  'chat-title',
  'mode-suggest',
  'chat-keypoints',
  'chat-topic-summary',
  'session-digest',
  'base-suggest',
  'stack-suggest',
  'mr-order',
  'explain-thread',
  'explain-thread-chat',
  'build-diagnose',
  'build-diagnose-chat',
  'build-resolve-conflict',
  'build-fix-edits',
  'test-log-finding',
  'meeting-import',
  'meeting-quick',
  'meeting-agenda',
  'meeting-message',
  'meeting-brief',
  'meeting-followup',
  'meeting-day',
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
  /** Sessions get Relay's MCP tools (Figma, meetings, Relay). */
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

/**
 * The agents whose one-shot AI answers (Ask AI, Explain, Create MR chat) can read images sent with a question. Others
 * get the file name only. Not `ENGINE_CAPS.images`, which is about agent sessions.
 */
export const AI_IMAGE_AGENTS: readonly CliKind[] = ['claude', 'codex'];
export const agentReadsImages = (kind: CliKind): boolean => AI_IMAGE_AGENTS.includes(kind);
/** Engines that read images in a one-shot answer: the Claude CLI, the Anthropic API and the Codex CLI. */
export const engineReadsImages = (engine: AiEngine): boolean =>
  engine === 'anthropic_api' || (kindOf(engine) !== null && agentReadsImages(kindOf(engine)!));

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
  /** Chats: when Relay's own rules cannot tell which mode fits, ask the `mode-suggest` AI template. Off by default. */
  modeSuggestAi: z.boolean().default(false),
  /**
   * Chats: an index of each chat's key points (topics, decisions, open items, findings), kept up to date after each
   * turn once a chat has a few turns (`chat-keypoints`). On by default; each chat can turn it off.
   */
  keyPointsAi: z.boolean().default(true),
  /** The turns a chat needs before its key points are listed (1: right after the first reply). */
  keyPointsMinTurns: z.number().int().min(1).max(10).default(1),
  /**
   * Chats in Chat mode: a suggested reply that asks for a change switches to Allow everything without the confirm
   * (the confirm's "don't ask again" for all chats). Off by default.
   */
  actionsAutoAllow: z.boolean().default(false),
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
  /** The thinking effort the answer ran with, when one was set (Settings, the session, the agent's flag). */
  effort: z.string().optional(),
  /** Set when the chosen model was refused (not in the plan, unknown id) and the default answered instead. */
  fallbackFrom: z.string().optional(),
  /** The account (pass) that answered, when the agent has several. */
  account: z.object({ id: z.string(), label: z.string() }).optional(),
  /** Accounts that were spent on the way here, in the order they were tried. */
  switchedFrom: z.array(z.object({ id: z.string(), label: z.string() })).optional(),
  /** When the answer was generated (epoch ms); a cached answer keeps its original time. */
  at: z.number().optional(),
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

/** A short name for a new Cockpit chat, from its first message. */
export const ChatTitleOutputSchema = z.object({ title: z.string() });

/**
 * Which way of working fits a chat draft or the agent's last reply, when Relay's own rules cannot tell: `ask` (Chat,
 * read-only), `acceptEdits` (Allow everything), `plan` (Plan first), `grill` (Grill me), or `none` (stay as it is).
 */
export const ModeSuggestOutputSchema = z.object({
  mode: z.enum(['ask', 'acceptEdits', 'plan', 'grill', 'none']),
});
export type ModeSuggestOutput = z.infer<typeof ModeSuggestOutputSchema>;

/** What a chat's key point is: a subject, something decided, something still open, or a fact found. */
export const KEY_POINT_KINDS = ['topic', 'decision', 'open', 'finding'] as const;
export const KeyPointKindSchema = z.enum(KEY_POINT_KINDS);
export type KeyPointKind = z.infer<typeof KeyPointKindSchema>;

/** A chat's whole index of key points, each with the turns it spans (see `keyPoints.ts`). */
export const ChatKeyPointsOutputSchema = z.object({
  points: z.array(
    z.object({
      kind: KeyPointKindSchema,
      title: z.string(),
      turnFrom: z.number(),
      turnTo: z.number(),
    }),
  ),
});
export type ChatKeyPointsOutput = z.infer<typeof ChatKeyPointsOutputSchema>;

/** One thread of a chat, summed up to pick it up again (markdown). */
export const ChatTopicSummaryOutputSchema = z.object({ summary: z.string() });
/** `session-digest`: a whole agent session summed up, for another session that @mentions it. */
export const SessionDigestOutputSchema = z.object({ summary: z.string() });

export const BaseSuggestOutputSchema = z.object({ base: z.string(), reason: z.string() });
export type BaseSuggestOutput = z.infer<typeof BaseSuggestOutputSchema>;
export const BaseSuggestResultSchema = BaseSuggestOutputSchema.extend({
  /** Null when there was only one candidate, so no AI ran. */
  generatedBy: AiGeneratedBySchema.nullable(),
});
export type BaseSuggestResult = z.infer<typeof BaseSuggestResultSchema>;

/** MR inbox: the order to merge one repo's open MRs, and which MR must land before which. */
export const MR_ORDER_LINK_KINDS = ['stack', 'target', 'files', 'code'] as const;
export const MrOrderOutputSchema = z.object({
  /** Every MR of the batch once, merge first at the top. */
  order: z.array(z.object({ iid: z.number().int(), reason: z.string() })),
  links: z.array(
    z.object({
      iid: z.number().int(),
      afterIid: z.number().int(),
      kind: z.enum(MR_ORDER_LINK_KINDS),
      reason: z.string(),
      confidence: z.enum(['high', 'medium', 'low']),
    }),
  ),
  risks: z.array(z.string()),
  summary: z.string(),
});
export type MrOrderOutput = z.infer<typeof MrOrderOutputSchema>;
export type MrOrderLink = MrOrderOutput['links'][number];
export const MrOrderResultSchema = z.object({
  repoId: z.string(),
  order: z.array(
    z.object({
      iid: z.number().int(),
      title: z.string(),
      sourceBranch: z.string(),
      targetBranch: z.string(),
      webUrl: z.string().nullable(),
      draft: z.boolean(),
      hasConflicts: z.boolean(),
      reason: z.string(),
    }),
  ),
  /** Links kept after cleaning. `stack` and `target` links come from git, not from the AI. */
  links: z.array(
    z.object({
      iid: z.number().int(),
      afterIid: z.number().int(),
      kind: z.enum(MR_ORDER_LINK_KINDS),
      reason: z.string(),
      confidence: z.enum(['high', 'medium', 'low']),
    }),
  ),
  risks: z.array(z.string()),
  summary: z.string(),
  /** MRs whose changed files could not be read from GitLab. */
  unread: z.array(z.number().int()),
  /** Open MRs left out because the batch is capped. */
  skipped: z.number().int().nonnegative(),
  cached: z.boolean(),
  generatedBy: AiGeneratedBySchema,
});
export type MrOrderResult = z.infer<typeof MrOrderResultSchema>;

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

/** One saved turn of a thread's "Ask AI" chat. */
export const ThreadChatTurnSchema = z.discriminatedUnion('role', [
  z.object({
    role: z.literal('user'),
    text: z.string(),
    at: z.number().optional(),
    /** Files sent with the question (kept in Relay's data folder while the chat is saved). */
    files: ChatFilesSchema.optional(),
  }),
  z.object({ role: z.literal('assistant'), text: z.string(), generatedBy: AiGeneratedBySchema }),
]);
export type ThreadChatTurn = z.infer<typeof ThreadChatTurnSchema>;

/**
 * A thread's "Ask AI" conversation as the server keeps it, so reopening the panel shows the same answers instead of
 * asking again. Cleared 14 days after the MR is merged or closed.
 */
export const ThreadChatStateSchema = z.object({
  explanation: ExplainThreadResultSchema.nullable(),
  turns: z.array(ThreadChatTurnSchema),
  updatedAt: z.number().int(),
});
export type ThreadChatState = z.infer<typeof ThreadChatStateSchema>;

/** `POST /api/cockpit/thread-explain`: the answer plus the conversation as saved after it. */
export type ThreadExplainResponse = (ExplainThreadResult | ExplainThreadChatResult) & {
  saved: ThreadChatState;
};

/**

/**
 * Meetings read from a screenshot or pasted text (a class schedule, an LMS list, another app's calendar). Dates and
 * times are the person's own wall clock; the server turns them into epochs in their time zone.
 */
export const MeetingImportItemSchema = z.object({
  title: z.string(),
  /** `YYYY-MM-DD` of the first (or only) meeting. */
  date: z.string(),
  /** `HH:mm`, 24-hour. */
  start: z.string(),
  end: z.string(),
  /** Weekdays it repeats on (0 = Sunday); empty when it happens once. */
  repeatWeekdays: z.array(z.int().min(0).max(6)),
  /** `YYYY-MM-DD` of the last repeat, or empty when unknown or one-off. */
  until: z.string(),
  joinUrl: z.string(),
  place: z.string(),
  notes: z.string(),
});
export const MeetingImportOutputSchema = z.object({
  meetings: z.array(MeetingImportItemSchema),
  /** One short line about what could not be read, or empty. */
  note: z.string(),
});
export type MeetingImportOutput = z.infer<typeof MeetingImportOutputSchema>;

/**
 * One meeting described in plain words ("sync with budi tomorrow 10am, 30 min, on meet"). Wall-clock date and time in
 * the person's zone; guests as written (names or e-mails), resolved by the server against the people they can invite.
 */
export const MeetingQuickOutputSchema = z.object({
  title: z.string(),
  /** `YYYY-MM-DD`, or empty when no day was said. */
  date: z.string(),
  /** `HH:mm`, 24-hour, or empty when no time was said. */
  start: z.string(),
  /** Length in minutes; 0 when not said. */
  minutes: z.int().min(0).max(1440),
  /** Weekdays it repeats on (0 = Sunday); empty when once. */
  repeatWeekdays: z.array(z.int().min(0).max(6)),
  until: z.string(),
  guests: z.array(z.string()),
  conference: z.enum(['none', 'meet', 'teams']),
  place: z.string(),
  notes: z.string(),
  /** One short line about what was unclear, or empty. */
  note: z.string(),
});
export type MeetingQuickOutput = z.infer<typeof MeetingQuickOutputSchema>;

/** A short agenda for a meeting, put in its notes (the description guests see). */
export const MeetingAgendaOutputSchema = z.object({ agenda: z.string() });
export type MeetingAgendaOutput = z.infer<typeof MeetingAgendaOutputSchema>;

/** A short message about a meeting (running late, can't make it, move it), to copy or e-mail. */
export const MeetingMessageOutputSchema = z.object({ subject: z.string(), text: z.string() });
export type MeetingMessageOutput = z.infer<typeof MeetingMessageOutputSchema>;

/** Points to read before a meeting. `ref` names an item Relay gave (`M1`, `C2`, `P`), or is empty. */
export const MeetingBriefOutputSchema = z.object({
  points: z.array(z.object({ text: z.string(), ref: z.string() })),
});
export type MeetingBriefOutput = z.infer<typeof MeetingBriefOutputSchema>;

/** Notes after a meeting, turned into a summary, decisions, actions and a follow-up e-mail. */
export const MeetingFollowupOutputSchema = z.object({
  summary: z.string(),
  decisions: z.array(z.string()),
  /** `owner`: a name or e-mail from the notes, or empty. `due`: `YYYY-MM-DD`, or empty. */
  actions: z.array(z.object({ text: z.string(), owner: z.string(), due: z.string() })),
  subject: z.string(),
  email: z.string(),
});
export type MeetingFollowupOutput = z.infer<typeof MeetingFollowupOutputSchema>;

/** The morning push about the day's meetings. */
export const MeetingDayOutputSchema = z.object({ title: z.string(), body: z.string() });
export type MeetingDayOutput = z.infer<typeof MeetingDayOutputSchema>;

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
  'chat-title': ChatTitleOutputSchema,
  'mode-suggest': ModeSuggestOutputSchema,
  'chat-keypoints': ChatKeyPointsOutputSchema,
  'chat-topic-summary': ChatTopicSummaryOutputSchema,
  'session-digest': SessionDigestOutputSchema,
  'base-suggest': BaseSuggestOutputSchema,
  'stack-suggest': StackSuggestOutputSchema,
  'mr-order': MrOrderOutputSchema,
  'explain-thread': ExplainThreadOutputSchema,
  'explain-thread-chat': ExplainThreadChatOutputSchema,
  'build-diagnose': BuildDiagnoseOutputSchema,
  'build-diagnose-chat': BuildChatOutputSchema,
  'build-resolve-conflict': BuildResolveConflictOutputSchema,
  'build-fix-edits': BuildFixEditsOutputSchema,
  'test-log-finding': LogFindingDraftSchema,
  'meeting-import': MeetingImportOutputSchema,
  'meeting-quick': MeetingQuickOutputSchema,
  'meeting-agenda': MeetingAgendaOutputSchema,
  'meeting-message': MeetingMessageOutputSchema,
  'meeting-brief': MeetingBriefOutputSchema,
  'meeting-followup': MeetingFollowupOutputSchema,
  'meeting-day': MeetingDayOutputSchema,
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
  if (template === 'build-diagnose-chat' && !(out as BuildChatOutput).answer.trim()) {
    return 'the answer is empty';
  }
  if (template === 'build-resolve-conflict') {
    const c = (out as BuildResolveConflictOutput).content;
    if (!c.trim()) return 'the file is empty';
    if (/^(<{7}|={7}|>{7})( |$)/m.test(c)) return 'conflict markers are left';
  }
  if (template === 'test-log-finding' && !(out as LogFindingDraft).title.trim()) {
    return 'the title is empty';
  }
  if (template === 'build-fix-edits') {
    const o = out as BuildFixEditsOutput;
    if (o.edits.length > BUILD_FIX_LIMITS.edits) return 'too many edits';
    if (new Set(o.edits.map((e) => e.path)).size > BUILD_FIX_LIMITS.files) return 'too many files';
  }
  if (template === 'build-diagnose') {
    const o = out as BuildDiagnoseOutput;
    if (!o.headline.trim()) return 'the headline is empty';
    if (o.headline.length > BUILD_DIAGNOSE_LIMITS.headline) return 'the headline is too long';
    if (o.steps.length > BUILD_DIAGNOSE_LIMITS.steps) return 'too many steps';
    if (o.where.length > BUILD_DIAGNOSE_LIMITS.where) return 'too many places';
    if (o.actions.length > BUILD_DIAGNOSE_LIMITS.actions) return 'too many actions';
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
