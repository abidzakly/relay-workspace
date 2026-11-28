import {
  API_PROVIDER_PRESETS,
  API_PROVIDERS,
  ApiProviderKeyRequestSchema,
  ApiProviderSchema,
  type ApiProvider,
  type ApiProviderInfo,
  type ClaudeBackendProfile,
} from '@relay/shared';
import type { FastifyInstance } from 'fastify';
import type { ConfigStore } from '../../config/store';
import { parseWith } from '../../http/errors';

/**
 * Keys for the model APIs (Anthropic, GLM on Z.ai, DeepSeek, a custom Anthropic-compatible one), pasted in
 * Settings > AI. Encrypted secrets (`secret.ai.<provider>.key`): never in the settings JSON, never sent back to the
 * browser (it sees `keySet` only), never logged.
 */

export const apiKeySecret = (p: ApiProvider) => `ai.${p}.key`;

/** Every key pasted in Settings, by provider. */
export function readApiKeys(store: ConfigStore): Partial<Record<ApiProvider, string>> {
  const out: Partial<Record<ApiProvider, string>> = {};
  for (const p of API_PROVIDERS) {
    const v = store.getSecret(apiKeySecret(p));
    if (v) out[p] = v;
  }
  return out;
}

export interface ApiKeyRouteDeps {
  store: ConfigStore;
  /** `ANTHROPIC_API_KEY` is set in `.env`. */
  anthropicFromEnv: boolean;
  /** Writes an audit row: which provider's key changed, never the key. */
  audit?: (provider: ApiProvider, set: boolean) => void;
}

export function registerApiKeyRoutes(app: FastifyInstance, d: ApiKeyRouteDeps): void {
  app.get('/api/ai/providers', async (): Promise<ApiProviderInfo[]> =>
    API_PROVIDERS.map((provider) => {
      const pasted = !!d.store.getSecret(apiKeySecret(provider));
      const fromEnv = provider === 'anthropic' && !pasted && d.anthropicFromEnv;
      return { provider, keySet: pasted || fromEnv, fromEnv };
    }),
  );

  app.put('/api/ai/providers/:provider/key', async (req) => {
    const provider = parseWith(ApiProviderSchema, (req.params as { provider?: unknown }).provider);
    const { key } = parseWith(ApiProviderKeyRequestSchema, req.body);
    d.store.setSecret(apiKeySecret(provider), key);
    d.audit?.(provider, key !== null);
    return { ok: true };
  });
}

/**
 * The provider Claude Code sessions run on (Settings > AI), with its key and models; null = the Anthropic login, or
 * the chosen provider is not usable (no key, or a custom API without its base URL and model).
 */
export function claudeBackendProfile(store: ConfigStore): ClaudeBackendProfile | null {
  const cfg = store.getGlobalStored().aiProviders;
  const p = cfg.claudeBackend;
  if (!p) return null;
  const token = store.getSecret(apiKeySecret(p));
  if (!token) return null;
  const preset = API_PROVIDER_PRESETS[p];
  const baseUrl = p === 'compat' ? cfg.compat.baseUrl : preset.baseUrl;
  const set = p === 'compat' ? cfg.compat.model : cfg[p].model;
  const model = set ?? preset.models?.default;
  if (!baseUrl || !model) return null;
  return { provider: p, baseUrl, token, model, fastModel: set ?? preset.models?.fast ?? model };
}

/** For the config export: the pasted keys (sealed with the rest of the secrets). */
export function collectApiKeys(
  store: ConfigStore,
): Partial<Record<ApiProvider, string>> | undefined {
  const keys = readApiKeys(store);
  return Object.keys(keys).length > 0 ? keys : undefined;
}

/** On import: a key the file holds replaces this machine's; a key it lacks is kept. */
export function applyApiKeys(
  store: ConfigStore,
  keys: Partial<Record<ApiProvider, string>> | undefined,
): void {
  for (const [p, v] of Object.entries(keys ?? {})) {
    const provider = ApiProviderSchema.safeParse(p);
    if (provider.success && v) store.setSecret(apiKeySecret(provider.data), v);
  }
}
