import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import {
  AI_CONCISE_STYLE,
  AI_JSON_INSTRUCTION,
  API_PROVIDER_PRESETS,
  ENGINE_CAPS,
  agentReadsImages,
  apiProviderOf,
  type AiProvidersConfig,
  type AccountRun,
  type AgentEffort,
  type CliKind,
  type AiEngine,
  type AiTemplate,
} from '@relay/shared';
import { ANTIGRAVITY_MODEL } from '../cockpit/antigravityCli';
import { CODEX_MODEL } from '../cockpit/codexCli';
import { HERMES_MODEL } from '../cockpit/hermesCli';
import { CURSOR_MODEL } from '../cockpit/cursorCli';
import type { AiImage, CockpitHost } from '../cockpit/host';

/**
 * AI engines. One interface:
 *  - `ClaudeCliProvider`: `claude -p` on the Mac through the cockpit host (the user's subscription, no API key).
 *  - `AnthropicApiProvider`: fallback with `ANTHROPIC_API_KEY` (structured outputs, zod-validated).
 *  - `CursorCliProvider`, `AntigravityCliProvider`: `cursor-agent -p` / `agy -p` on the Mac, tried in `ENGINE_ORDER`
 *    when Claude fails (e.g. a usage limit).
 * `tier`: `fast` (Haiku) for generated review and MR text, `default` (Opus) for the prompt a coding agent will act on.
 */

export const AI_MODELS = { default: 'claude-opus-5-5', fast: 'claude-haiku-5-5' } as const;
export type AiTier = keyof typeof AI_MODELS;

/**
 * The model an engine answers on when Settings picks none: Claude's tier model, the agent's own default for the other
 * CLIs, and for an API provider the model set in Settings, else its preset's tier model.
 */
export function builtInModel(
  engine: AiEngine,
  tier: AiTier,
  providers?: AiProvidersConfig,
): string {
  if (engine === 'cursor_cli') return CURSOR_MODEL;
  if (engine === 'antigravity_cli') return ANTIGRAVITY_MODEL;
  if (engine === 'codex_cli') return CODEX_MODEL;
  if (engine === 'hermes_cli') return HERMES_MODEL;
  const p = apiProviderOf(engine);
  if (p && p !== 'anthropic') {
    const set = p === 'compat' ? providers?.compat.model : providers?.[p].model;
    return set ?? API_PROVIDER_PRESETS[p].models?.[tier] ?? AI_MODELS[tier];
  }
  return AI_MODELS[tier];
}

export interface AiCompleteRequest<S extends z.ZodType> {
  template: AiTemplate;
  prompt: string;
  schema: S;
  tier: AiTier;
  /** Overrides the built-in model for this engine. */
  model?: string | undefined;
  /** Claude engines: overrides the tier's effort (Settings > AI). */
  effort?: AgentEffort | undefined;
  /** CLI engines: the account (login home or key) to answer as; unset = the CLI's own login. */
  account?: AccountRun | undefined;
  /** Images that go with the prompt. Engines that cannot read them refuse with `ai_unavailable`. */
  images?: AiImage[] | undefined;
}

const effortOf = (req: { tier: AiTier; effort?: AgentEffort | undefined }): AgentEffort =>
  req.effort ?? (req.tier === 'fast' ? 'low' : 'medium');

export class AiError extends Error {
  constructor(
    readonly code: 'ai_unavailable' | 'ai_bad_output' | 'ai_failed' | 'ai_refused',
    message: string,
  ) {
    super(message);
    this.name = 'AiError';
  }
}

export interface AiProvider {
  readonly engine: AiEngine;
  complete<S extends z.ZodType>(req: AiCompleteRequest<S>): Promise<z.infer<S>>;
}

function jsonObjectIn(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start)
    throw new AiError('ai_bad_output', 'the answer had no JSON object');
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new AiError('ai_bad_output', 'the answer was not valid JSON');
  }
}

/**
 * The JSON object in a text answer (tolerates ```json fences and prose around it). Exported for tests. The whole text
 * goes first, because a string inside the object can hold a code fence of its own; a fence only decides when prose
 * around it has braces too.
 */
export function extractJson(text: string): unknown {
  try {
    return jsonObjectIn(text);
  } catch (e) {
    const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
    if (!fenced) throw e;
    return jsonObjectIn(fenced[1]!);
  }
}

/** A headless CLI on the host: no structured outputs, so the schema goes in the prompt and the answer is validated. */
async function completeOnHost<S extends z.ZodType>(
  host: CockpitHost,
  req: AiCompleteRequest<S>,
  run: { engine: CliKind; model: string; timeoutMs: number },
): Promise<z.infer<S>> {
  if (req.images?.length && !agentReadsImages(run.engine)) {
    throw new AiError('ai_unavailable', `${run.engine} cannot read images here`);
  }
  const schema = JSON.stringify(z.toJSONSchema(req.schema));
  const prompt = `${req.prompt}

${AI_JSON_INSTRUCTION}
${schema}`;
  const { text } = await host.ai({
    prompt,
    ...run,
    ...(ENGINE_CAPS[run.engine].effort ? { effort: effortOf(req) } : {}),
    ...(req.account ? { account: req.account } : {}),
    ...(req.images?.length ? { images: req.images } : {}),
  });
  const parsed = req.schema.safeParse(extractJson(text));
  if (!parsed.success) throw new AiError('ai_bad_output', 'the answer did not match the schema');
  return parsed.data as z.infer<S>;
}

export class ClaudeCliProvider implements AiProvider {
  readonly engine = 'claude_cli' as const;
  constructor(
    private readonly host: CockpitHost,
    private readonly timeoutMs = 180_000,
  ) {}

  complete<S extends z.ZodType>(req: AiCompleteRequest<S>): Promise<z.infer<S>> {
    return completeOnHost(this.host, req, {
      engine: 'claude',
      model: req.model ?? AI_MODELS[req.tier],
      timeoutMs: this.timeoutMs,
    });
  }
}

export class CursorCliProvider implements AiProvider {
  readonly engine = 'cursor_cli' as const;
  constructor(
    private readonly host: CockpitHost,
    private readonly timeoutMs = 180_000,
  ) {}

  complete<S extends z.ZodType>(req: AiCompleteRequest<S>): Promise<z.infer<S>> {
    return completeOnHost(this.host, req, {
      engine: 'cursor',
      model: req.model ?? CURSOR_MODEL,
      timeoutMs: this.timeoutMs,
    });
  }
}

export class AntigravityCliProvider implements AiProvider {
  readonly engine = 'antigravity_cli' as const;
  constructor(
    private readonly host: CockpitHost,
    private readonly timeoutMs = 180_000,
  ) {}

  complete<S extends z.ZodType>(req: AiCompleteRequest<S>): Promise<z.infer<S>> {
    return completeOnHost(this.host, req, {
      engine: 'antigravity',
      model: req.model ?? ANTIGRAVITY_MODEL,
      timeoutMs: this.timeoutMs,
    });
  }
}

export class CodexCliProvider implements AiProvider {
  readonly engine = 'codex_cli' as const;
  constructor(
    private readonly host: CockpitHost,
    private readonly timeoutMs = 180_000,
  ) {}

  complete<S extends z.ZodType>(req: AiCompleteRequest<S>): Promise<z.infer<S>> {
    return completeOnHost(this.host, req, {
      engine: 'codex',
      model: req.model ?? CODEX_MODEL,
      timeoutMs: this.timeoutMs,
    });
  }
}

/**
 * A model API with a key: Anthropic, or an Anthropic-compatible one (GLM on Z.ai, DeepSeek, a custom base URL).
 * Anthropic gets structured outputs; the compatible ones get the schema in the prompt and the answer validated, like
 * the CLIs, since they may not support `output_config`.
 */
export class HermesCliProvider implements AiProvider {
  readonly engine = 'hermes_cli' as const;
  constructor(
    private readonly host: CockpitHost,
    private readonly timeoutMs = 180_000,
  ) {}

  complete<S extends z.ZodType>(req: AiCompleteRequest<S>): Promise<z.infer<S>> {
    return completeOnHost(this.host, req, {
      engine: 'hermes',
      model: req.model ?? HERMES_MODEL,
      timeoutMs: this.timeoutMs,
    });
  }
}

export class AnthropicApiProvider implements AiProvider {
  readonly engine: AiEngine;
  private readonly client: Anthropic;
  private readonly name: string;

  constructor(
    apiKey: string,
    private readonly opts: { engine?: AiEngine; baseURL?: string; label?: string } = {},
  ) {
    this.engine = opts.engine ?? 'anthropic_api';
    this.name = opts.label ?? 'the Anthropic API';
    // The compatible APIs document a bearer token (Claude Code's ANTHROPIC_AUTH_TOKEN); the SDK takes one or the other.
    this.client = new Anthropic(
      opts.baseURL ? { baseURL: opts.baseURL, authToken: apiKey } : { apiKey },
    );
  }

  async complete<S extends z.ZodType>(req: AiCompleteRequest<S>): Promise<z.infer<S>> {
    if (this.opts.baseURL) return this.completeCompatible(req);
    let res;
    try {
      res = await this.client.messages.parse({
        model: req.model ?? AI_MODELS[req.tier],
        max_tokens: 16000,
        system: AI_CONCISE_STYLE,
        messages: [
          {
            role: 'user',
            content: req.images?.length
              ? [
                  ...req.images.map((i) => ({
                    type: 'image' as const,
                    source: {
                      type: 'base64' as const,
                      media_type: i.mediaType,
                      data: i.dataBase64,
                    },
                  })),
                  { type: 'text' as const, text: req.prompt },
                ]
              : req.prompt,
          },
        ],
        output_config: {
          format: zodOutputFormat(req.schema as unknown as z.ZodObject),
          effort: effortOf(req),
        },
      });
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) {
        throw new AiError('ai_unavailable', 'ANTHROPIC_API_KEY was rejected');
      }
      if (e instanceof Anthropic.NotFoundError) {
        throw new AiError('ai_failed', `model not found: ${req.model ?? AI_MODELS[req.tier]}`);
      }
      if (e instanceof Anthropic.RateLimitError) throw new AiError('ai_failed', 'rate limited');
      if (e instanceof Anthropic.APIError) throw new AiError('ai_failed', `API error ${e.status}`);
      throw new AiError('ai_failed', 'the Anthropic API could not be reached');
    }
    if (res.stop_reason === 'refusal') throw new AiError('ai_refused', 'the model declined');
    const parsed = req.schema.safeParse(res.parsed_output);
    if (!parsed.success) throw new AiError('ai_bad_output', 'the answer did not match the schema');
    return parsed.data as z.infer<S>;
  }

  private async completeCompatible<S extends z.ZodType>(
    req: AiCompleteRequest<S>,
  ): Promise<z.infer<S>> {
    const model = req.model ?? AI_MODELS[req.tier];
    if (req.images?.length)
      throw new AiError('ai_unavailable', `${this.name} cannot read images here`);
    const schema = JSON.stringify(z.toJSONSchema(req.schema));
    let res;
    try {
      res = await this.client.messages.create({
        model,
        max_tokens: 16000,
        system: AI_CONCISE_STYLE,
        messages: [{ role: 'user', content: `${req.prompt}\n\n${AI_JSON_INSTRUCTION}\n${schema}` }],
      });
    } catch (e) {
      if (
        e instanceof Anthropic.AuthenticationError ||
        e instanceof Anthropic.PermissionDeniedError
      ) {
        throw new AiError('ai_unavailable', `the key for ${this.name} was rejected`);
      }
      if (e instanceof Anthropic.NotFoundError)
        throw new AiError('ai_failed', `model not found: ${model}`);
      if (e instanceof Anthropic.RateLimitError) throw new AiError('ai_failed', 'rate limited');
      if (e instanceof Anthropic.APIError) {
        const why = e.message.replace(/\s+/g, ' ').slice(0, 160);
        throw new AiError('ai_failed', `${this.name} error ${e.status}: ${why}`);
      }
      throw new AiError('ai_failed', `${this.name} could not be reached`);
    }
    const text = res.content
      .map((c) => (c.type === 'text' ? c.text : ''))
      .join('')
      .trim();
    const parsed = req.schema.safeParse(extractJson(text));
    if (!parsed.success) throw new AiError('ai_bad_output', 'the answer did not match the schema');
    return parsed.data as z.infer<S>;
  }
}
