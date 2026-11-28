import { z } from 'zod';

/**
 * Model APIs Relay can call with a key pasted in Settings > AI. All speak the Anthropic Messages API, so one client
 * serves them, and Claude Code can run on them too (`ANTHROPIC_BASE_URL` + `ANTHROPIC_AUTH_TOKEN`, as the providers
 * document). `anthropic` is Anthropic itself (`ANTHROPIC_API_KEY` in `.env` still works); `compat` is any other
 * Anthropic-compatible endpoint the user names.
 */
export const API_PROVIDERS = ['anthropic', 'zai', 'deepseek', 'compat'] as const;
export const ApiProviderSchema = z.enum(API_PROVIDERS);
export type ApiProvider = z.infer<typeof ApiProviderSchema>;

/** Providers Claude Code sessions can run on instead of the Anthropic login. */
export const CLAUDE_BACKENDS = ['zai', 'deepseek', 'compat'] as const;
export const ClaudeBackendSchema = z.enum(CLAUDE_BACKENDS);
export type ClaudeBackend = z.infer<typeof ClaudeBackendSchema>;

export interface ApiProviderPreset {
  label: string;
  /** Anthropic-compatible base URL; null = the SDK default (`anthropic`) or the user's own (`compat`). */
  baseUrl: string | null;
  /** The model for answers that must be good (`default` tier) and for quick ones (`fast` tier). */
  models: { default: string; fast: string } | null;
  /** Models offered in pickers. */
  choices: readonly { id: string; label: string }[];
  billing: 'subscription' | 'per-token' | 'unknown';
  /** Where the key comes from. */
  keyUrl: string | null;
}

export const API_PROVIDER_PRESETS: Readonly<Record<ApiProvider, ApiProviderPreset>> = {
  anthropic: {
    label: 'Anthropic API',
    baseUrl: null,
    models: { default: 'claude-opus-5-5', fast: 'claude-haiku-5-5' },
    choices: [],
    billing: 'per-token',
    keyUrl: 'https://console.anthropic.com/settings/keys',
  },
  zai: {
    label: 'GLM (Z.ai)',
    baseUrl: 'https://api.z.ai/api/anthropic',
    models: { default: 'glm-5.4', fast: 'glm-5.3-flash' },
    choices: [
      { id: 'glm-5.4', label: 'GLM-5.4' },
      { id: 'glm-5.3-flash', label: 'GLM-5.3 Flash' },
    ],
    billing: 'subscription',
    keyUrl: 'https://z.ai/manage-apikey/apikey-list',
  },
  deepseek: {
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/anthropic',
    models: { default: 'deepseek-v4-pro', fast: 'deepseek-flash' },
    choices: [
      { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro' },
      { id: 'deepseek-flash', label: 'DeepSeek Flash' },
    ],
    billing: 'per-token',
    keyUrl: 'https://platform.deepseek.com/api_keys',
  },
  compat: {
    label: 'Custom API',
    baseUrl: null,
    models: null,
    choices: [],
    billing: 'unknown',
    keyUrl: null,
  },
};

const ModelIdSchema = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/i);

/**
 * Non-secret provider settings (the keys are encrypted secrets, never in this JSON). `model` overrides the preset's
 * models for both tiers; `compat` needs a base URL and a model to be usable.
 */
export const AiProvidersConfigSchema = z
  .object({
    zai: z.object({ model: ModelIdSchema.optional() }).prefault({}),
    deepseek: z.object({ model: ModelIdSchema.optional() }).prefault({}),
    compat: z
      .object({
        baseUrl: z
          .string()
          .url()
          .regex(/^https:\/\//, 'use https')
          .optional(),
        model: ModelIdSchema.optional(),
        label: z.string().trim().min(1).max(40).optional(),
      })
      .prefault({}),
    /** Claude Code sessions run on this provider instead of the Anthropic login. Unset = Anthropic. */
    claudeBackend: ClaudeBackendSchema.optional(),
  })
  .prefault({});
export type AiProvidersConfig = z.infer<typeof AiProvidersConfigSchema>;

/**
 * A Claude Code session run on another provider: what the host puts in that session's environment only
 * (`ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, the model variables). The token is never written to disk.
 */
export const ClaudeBackendProfileSchema = z
  .object({
    provider: ClaudeBackendSchema,
    baseUrl: z
      .string()
      .url()
      .regex(/^https:\/\//),
    token: z.string().min(8).max(500),
    model: ModelIdSchema,
    fastModel: ModelIdSchema,
  })
  .strict();
export type ClaudeBackendProfile = z.infer<typeof ClaudeBackendProfileSchema>;

/** One Hermes auth action (Settings > AI > Hermes): the provider ids are Hermes' own. */
const HermesProviderSchema = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/i);
export const HermesOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('keyProviders') }),
  z.object({
    op: z.literal('addKey'),
    provider: HermesProviderSchema,
    key: z.string().trim().min(8).max(500),
  }),
  z.object({ op: z.literal('logout'), provider: HermesProviderSchema }),
  z.object({ op: z.literal('startLogin'), provider: HermesProviderSchema }),
  z.object({ op: z.literal('loginState'), id: z.string().uuid() }),
  z.object({ op: z.literal('cancelLogin'), id: z.string().uuid() }),
]);
export type HermesOp = z.infer<typeof HermesOpSchema>;

/** A Hermes OAuth login in progress: what Hermes printed (the URL and code), and whether it ended. */
export interface HermesLoginState {
  id: string;
  provider: string;
  output: string;
  /** The sign-in page Hermes printed (`Open: …`), once it did. */
  url: string | null;
  /** The device code to confirm there (`enter code: …`). */
  code: string | null;
  done: boolean;
  ok: boolean;
}

/** What `GET /api/ai/providers` reports per provider: never the key itself. */
export interface ApiProviderInfo {
  provider: ApiProvider;
  keySet: boolean;
  /** The key comes from `.env` (`ANTHROPIC_API_KEY`), not Settings: it cannot be cleared here. */
  fromEnv: boolean;
}

export const ApiProviderKeyRequestSchema = z
  .object({
    /** The key; null removes it. */
    key: z.string().trim().min(8).max(500).nullable(),
  })
  .strict();
