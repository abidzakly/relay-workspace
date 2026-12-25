import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  AGENT_LABELS,
  AI_ENGLISH_TEMPLATES,
  AI_OUTPUT_SCHEMAS,
  aiLanguageNote,
  type AiLanguage,
  API_PROVIDERS,
  API_PROVIDER_PRESETS,
  apiProviderOf,
  type AiProvidersConfig,
  type ApiProvider,
  ENGINE_CAPS,
  ENGINE_ORDER,
  engineReadsImages,
  aiOutputProblem,
  buildTestResult,
  engineOf,
  kindOf,
  resolveEngineOrder,
  featureTierOf,
  tierPref,
  type AgentEffort,
  type AgentKind,
  type AiFeatureTier,
  type AiTiers,
  type CliKind,
  type AiChain,
  type AiEngineInfo,
  type Check,
  type ConnectionTestResult,
  type AiEngine,
  type AiEngineStatus,
  type AiModelChoice,
  type AiModels,
  type AiGeneratedBy,
  type AiOutput,
  type AiPrompts,
  type AiTemplate,
  type AiUsageResponse,
} from '@relay/shared';
import type { AppDb } from '../../db';
import { aiCache } from '../../db/schema';
import type { Logger } from '../../util/logger';
import {
  agentHealth,
  type AiImage,
  type CockpitHost,
  type CockpitHostHealth,
} from '../cockpit/host';
import {
  AiError,
  AnthropicApiProvider,
  AntigravityCliProvider,
  ClaudeCliProvider,
  CodexCliProvider,
  HermesCliProvider,
  CursorCliProvider,
  builtInModel,
  type AiProvider,
  type AiTier,
} from './provider';
import { isModelUnavailable, modelUnavailableReason } from './modelFallback';
import { renderTemplate } from './templates';
import { buildUsage } from './usage';
import { currentPin } from './agentPin';
import type { AgentAccountService } from './accounts/accountService';
import { AccountsSpentError, rotateAccounts } from './accounts/oneShotRotate';

/**
 * The one entry point for AI: tries the engines in `ENGINE_ORDER` (the CLIs on the Mac, then the API key), renders
 * the template, validates the output with zod + range checks, and
 * caches answers in `ai_cache`.
 */

export interface AiServiceDeps {
  store: AppDb;
  log: Logger;
  /** null = no cockpit host (CLI engine off). */
  host: CockpitHost | null;
  /** `ANTHROPIC_API_KEY` from `.env`; a key pasted in Settings wins. */
  apiKey?: string | undefined;
  /** Keys pasted in Settings > AI, by provider; read on every run. */
  apiKeys?: () => Partial<Record<ApiProvider, string>>;
  /** Provider settings (models, the custom base URL); read on every run. */
  providersConfig?: () => AiProvidersConfig;
  /** Per-feature agent/model choice from Settings; read on every run so edits apply at once. */
  models?: () => AiModels;
  /** Feature tiers and the model + effort per tier and engine (Settings > AI); read on every run. */
  tiers?: () => AiTiers;
  /** The user's fallback chain (order, engines switched off); read on every run. Unset = `ENGINE_ORDER`, all on. */
  chain?: () => AiChain;
  /** Prompt overrides from Settings > AI prompts; read on every run. */
  prompts?: () => AiPrompts;
  /** Settings' AI language; answers are in English when unset. */
  language?: () => AiLanguage;
  now?: () => number;
  /** Tests inject providers. */
  providers?: AiProvider[];
  /** Several accounts per agent: asked in turn when one is spent. Unset = each CLI's own login only. */
  accounts?: AgentAccountService;
}

/**
 * An agent the user picked for one call (e.g. the thread "Ask AI" picker); `claude` = the CLI, else the API key.
 * Without a model it answers on the user's choice for the feature's tier.
 */
export interface PinnedAgent {
  kind: AgentKind;
  model?: string | undefined;
  /** The account (pass) picked for this call; unset = whichever holds the baton. */
  accountId?: string | undefined;
}

/** Claude models answer on the Claude CLI and on the API key alike. */
const claudeModels = (engine: AiEngine): boolean =>
  engine === 'claude_cli' || engine === 'anthropic_api';

/** Takes a thinking effort: the API, and every CLI whose agent supports one. */
const takesEffort = (engine: AiEngine): boolean => {
  const kind = kindOf(engine);
  return kind ? ENGINE_CAPS[kind].effort : true;
};

/** Per-agent text for "Test AI connection". */
const TEST_TEXT: Record<CliKind, { label: string; failHint: string; skipHint: string }> = {
  claude: {
    label: 'Claude CLI',
    failHint:
      'Often a spent usage limit or a logged-out CLI; run `claude` on the Mac. The next engine takes over meanwhile.',
    skipHint: 'Install and log in to the Claude CLI on the Mac.',
  },
  codex: {
    label: 'Codex CLI',
    failHint: 'Often a spent usage limit or a logged-out CLI; run `codex login status` on the Mac.',
    skipHint:
      'Install the Codex CLI and run `codex login`, or restart `pnpm agent` after updating.',
  },
  cursor: {
    label: 'Cursor CLI',
    failHint: 'Log in with `cursor-agent login` on the Mac.',
    skipHint: 'Install the Cursor CLI, or restart `pnpm agent` after updating.',
  },
  hermes: {
    label: 'Hermes Agent',
    failHint: 'Check the provider login or key in Settings > AI (Hermes), or its free-tier limit.',
    skipHint: 'Install Hermes Agent and add a provider login or key in Settings > AI.',
  },
  antigravity: {
    label: 'Antigravity CLI',
    failHint: 'Run `agy` on the Mac and sign in with Google (or set GEMINI_API_KEY there).',
    skipHint:
      'Install the Antigravity CLI (`agy`) and sign in, or restart `pnpm agent` after updating.',
  },
};

/** How long an engine that failed is asked last. */
const ENGINE_COOLDOWN_MS = 5 * 60_000;

/** The provider tier of a feature tier: Light answers on the fast model, Medium and Heavy on the default one. */
const providerTier = (tier: AiFeatureTier): AiTier => (tier === 'light' ? 'fast' : 'default');

export class AiService {
  private readonly clis: Partial<Record<CliKind, AiProvider>>;
  /** Which CLIs the host reported runnable, cached for a minute. `reason` is Claude's, for `status()`. */
  private cliOk: {
    ok: Partial<Record<CliKind, boolean>>;
    reasons?: Partial<Record<CliKind, string | null>>;
    reason: string | null;
    at: number;
  } | null = null;
  /**
   * Engines that just failed (a spent usage limit, a timeout), skipped until this time while another engine can answer.
   * Without it, every AI action waited for the failing engine to give up before the next one was asked.
   */
  private readonly cooling = new Map<AiEngine, number>();

  constructor(private readonly d: AiServiceDeps) {
    this.clis = d.host
      ? {
          claude: new ClaudeCliProvider(d.host),
          codex: new CodexCliProvider(d.host),
          cursor: new CursorCliProvider(d.host),
          antigravity: new AntigravityCliProvider(d.host),
          hermes: new HermesCliProvider(d.host),
        }
      : {};
  }

  /** The key, base URL and label an API provider would use now, or why it cannot be used. */
  private apiSetup(
    p: ApiProvider,
  ): { key: string; baseURL: string | undefined; label: string } | { missing: string } {
    const key = this.d.apiKeys?.()[p] ?? (p === 'anthropic' ? this.d.apiKey : undefined);
    const preset = API_PROVIDER_PRESETS[p];
    if (!key) {
      return {
        missing:
          p === 'anthropic'
            ? 'No key: set ANTHROPIC_API_KEY or paste one in Settings > AI.'
            : `No ${preset.label} key: paste one in Settings > AI.`,
      };
    }
    if (p === 'compat') {
      const c = this.d.providersConfig?.().compat;
      if (!c?.baseUrl || !c.model)
        return { missing: 'Set the base URL and model in Settings > AI.' };
      return { key, baseURL: c.baseUrl, label: c.label ?? preset.label };
    }
    return { key, baseURL: preset.baseUrl ?? undefined, label: preset.label };
  }

  /** One client per provider and key, rebuilt only when the key or base URL changes. */
  private readonly apiClients = new Map<string, AnthropicApiProvider>();
  private apiProvider(engine: AiEngine): AiProvider | null {
    const p = apiProviderOf(engine);
    if (!p) return null;
    const setup = this.apiSetup(p);
    if ('missing' in setup) return null;
    const id = `${engine}\n${setup.key}\n${setup.baseURL ?? ''}`;
    let client = this.apiClients.get(id);
    if (!client) {
      for (const k of this.apiClients.keys())
        if (k.startsWith(`${engine}\n`)) this.apiClients.delete(k);
      try {
        client = new AnthropicApiProvider(setup.key, {
          engine,
          ...(setup.baseURL ? { baseURL: setup.baseURL } : {}),
          label: setup.label,
        });
      } catch (e) {
        this.d.log.warn({ engine, err: (e as Error).message }, 'ai api client not created');
        return null;
      }
      this.apiClients.set(id, client);
    }
    return client;
  }

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  private noteHealth(h: CockpitHostHealth): void {
    const ok: Partial<Record<CliKind, boolean>> = {};
    const reasons: Partial<Record<CliKind, string | null>> = {};
    for (const engine of ENGINE_ORDER) {
      const kind = kindOf(engine);
      if (!kind) continue;
      const a = agentHealth(h, kind);
      ok[kind] = a.available;
      reasons[kind] = a.reason;
    }
    this.cliOk = { ok, reasons, reason: h.claude.reason, at: this.now() };
  }

  /** Engine in use. The CLI check is cached for a minute. */
  async status(): Promise<AiEngineStatus> {
    const [p] = await this.chain();
    if (p) return { engine: p.engine, reason: null };
    return { engine: 'none', reason: this.cliOk?.reason ?? 'no AI engine configured' };
  }

  /**
   * "Test AI connection": a real one-line round trip to each engine, so a spent usage limit shows up here and not
   * only when a deck fails. Bypasses the health caches; changes nothing and is not cached.
   */
  async test(): Promise<ConnectionTestResult> {
    const t = this.now();
    const host = this.d.host;
    const ping = z.object({ ok: z.literal(true) });
    const timed = async (
      run: () => Promise<unknown>,
    ): Promise<{ ms: number; error: string | null }> => {
      const start = Date.now();
      try {
        await run();
        return { ms: Date.now() - start, error: null };
      } catch (e) {
        return { ms: Date.now() - start, error: (e as Error).message };
      }
    };
    const check = (
      id: string,
      label: string,
      r: { ms: number; error: string | null },
      hint: string,
    ): Check =>
      r.error === null
        ? {
            id,
            group: 'ai',
            label,
            status: 'pass',
            message: `Answered in ${(r.ms / 1000).toFixed(1)} s.`,
          }
        : { id, group: 'ai', label, status: 'fail', message: r.error, hint };
    const skip = (id: string, label: string, message: string, hint?: string): Check => ({
      id,
      group: 'ai',
      label,
      status: 'skip',
      message,
      ...(hint ? { hint } : {}),
    });
    const prompt = 'Reply with the text ok, nothing else.';

    const checks: Check[] = [];
    /** Engines that answered the ping. */
    const answered = new Set<AiEngine>();
    if (!host) {
      checks.push(
        skip(
          'ai.host',
          'Mac host',
          'No cockpit host: the coding agent CLIs are off.',
          'Run `pnpm agent` on the Mac.',
        ),
      );
    } else {
      let health: CockpitHostHealth | undefined;
      try {
        health = await host.health(true);
        this.noteHealth(health);
        checks.push({
          id: 'ai.host',
          group: 'ai',
          label: 'Mac host',
          status: 'pass',
          message: 'Reachable.',
        });
      } catch (e) {
        this.cliOk = null;
        checks.push({
          id: 'ai.host',
          group: 'ai',
          label: 'Mac host',
          status: 'fail',
          message: (e as Error).message,
          hint: 'Run `pnpm agent` on the Mac.',
        });
      }
      if (health) {
        const h = health;
        const kinds = ENGINE_ORDER.map(kindOf).filter((k): k is CliKind => k !== null);
        const runs = await Promise.all(
          kinds.map((kind) =>
            agentHealth(h, kind).available
              ? timed(() =>
                  host.ai({
                    prompt,
                    model: builtInModel(engineOf(kind), 'fast'),
                    timeoutMs: 45_000,
                    engine: kind,
                  }),
                )
              : null,
          ),
        );
        kinds.forEach((kind, i) => {
          const r = runs[i];
          const text = TEST_TEXT[kind];
          if (r) {
            checks.push(check(`ai.${kind}`, text.label, r, text.failHint));
            if (r.error === null) answered.add(engineOf(kind));
          } else {
            checks.push(
              skip(
                `ai.${kind}`,
                text.label,
                agentHealth(h, kind).reason ?? 'Not available.',
                text.skipHint,
              ),
            );
          }
        });
      }
    }
    const apiRuns = await Promise.all(
      API_PROVIDERS.map(async (p) => {
        const engine = `${p}_api` as AiEngine;
        const provider = this.apiProvider(engine);
        if (!provider) return { p, engine, r: null };
        const r = await timed(() =>
          provider.complete({
            template: 'triage',
            prompt: 'Reply with {"ok": true}',
            schema: ping,
            tier: 'fast',
            model: builtInModel(engine, 'fast', this.d.providersConfig?.()),
          }),
        );
        return { p, engine, r };
      }),
    );
    for (const { p, engine, r } of apiRuns) {
      const label = API_PROVIDER_PRESETS[p].label;
      const id = p === 'anthropic' ? 'ai.api' : `ai.api.${p}`;
      if (r) {
        checks.push(check(id, label, r, 'Check the key, its credit or plan, and the rate limit.'));
        if (r.error === null) answered.add(engine);
      } else if (p === 'anthropic') {
        checks.push(skip(id, label, 'No key set (optional).'));
      }
    }

    // What the user cares about: does an AI action get an answer, and from whom.
    const chainCfg = this.d.chain?.();
    const offSet = new Set(chainCfg?.off ?? []);
    const order = resolveEngineOrder(chainCfg).filter((e) => answered.has(e) && !offSet.has(e));
    const name = (e: AiEngine) => {
      const kind = kindOf(e);
      const p = apiProviderOf(e);
      return kind ? AGENT_LABELS[kind] : p ? API_PROVIDER_PRESETS[p].label : e;
    };
    const [first, ...rest] = order;
    const fallback = rest.length > 0 ? `fallback: ${rest.map(name).join(', ')}` : 'no fallback';
    checks.push(
      !first
        ? {
            id: 'ai.fallback',
            group: 'ai',
            label: 'AI actions',
            status: 'fail',
            message: 'No engine answers: decks fall back to heuristics, AI actions fail.',
            hint: 'Fix at least one of the engines above.',
          }
        : claudeModels(first)
          ? {
              id: 'ai.fallback',
              group: 'ai',
              label: 'AI actions',
              status: 'pass',
              message: `Answered by ${name(first)}; ${fallback}.`,
            }
          : {
              id: 'ai.fallback',
              group: 'ai',
              label: 'AI actions',
              status: 'warn',
              message: `Claude is down: AI actions go to ${name(first)} (not Opus/Haiku); ${fallback}.`,
              hint: 'Fix Claude to get the Claude models back.',
            },
    );
    return buildTestResult(checks, t);
  }

  /**
   * Re-reads host health when the cached one is over a minute old. A stale reading is used meanwhile (the probe runs
   * in the background), so starting a chat never waits on it; only the very first reading is waited for.
   */
  private async refreshHealth(): Promise<void> {
    if (!this.d.host || (this.cliOk && this.now() - this.cliOk.at <= 60_000)) return;
    const probe = (this.healthProbe ??= this.probeHealth().finally(() => {
      this.healthProbe = null;
    }));
    if (!this.cliOk) await probe;
  }

  private healthProbe: Promise<void> | null = null;

  private async probeHealth(): Promise<void> {
    try {
      this.noteHealth(await this.d.host!.health());
    } catch (e) {
      this.cliOk = { ok: {}, reason: (e as Error).message, at: this.now() };
    }
  }

  /** The provider of an engine when it can answer now (CLI runnable, or key set), else null. */
  private providerOf(engine: AiEngine): AiProvider | null {
    const kind = kindOf(engine);
    if (!kind) return this.apiProvider(engine);
    return this.cliOk?.ok[kind] ? (this.clis[kind] ?? null) : null;
  }

  /** Engines to try: the user's chain order, without the ones switched off or unavailable. */
  private async chain(): Promise<AiProvider[]> {
    if (this.d.providers) return this.d.providers;
    await this.refreshHealth();
    const chain = this.d.chain?.();
    const off = new Set(chain?.off ?? []);
    return resolveEngineOrder(chain)
      .filter((e) => !off.has(e))
      .map((e) => this.providerOf(e))
      .filter((p) => p !== null);
  }

  /** Drops the cached host health, e.g. after a Hermes login or key change. */
  forgetHealth(): void {
    this.cliOk = null;
  }

  /** Every engine in the user's order, with whether it can answer and whether it is switched on (Settings > AI). */
  async engines(refresh = false): Promise<AiEngineInfo[]> {
    if (refresh) this.cliOk = null;
    await this.refreshHealth();
    const chain = this.d.chain?.();
    const off = new Set(chain?.off ?? []);
    return resolveEngineOrder(chain).map((engine) => {
      const available = this.providerOf(engine) !== null;
      const kind = kindOf(engine);
      const reason = available
        ? null
        : kind
          ? (this.cliOk?.reasons?.[kind] ?? (this.d.host ? 'Not available.' : 'No cockpit host.'))
          : (() => {
              const p = apiProviderOf(engine);
              const setup = p ? this.apiSetup(p) : null;
              return setup && 'missing' in setup ? setup.missing : 'Not available.';
            })();
      return { engine, available, reason, on: !off.has(engine) };
    });
  }

  /** Plan-limit usage per engine, in the user's order, with Relay's own cooldowns (`usage.ts`). */
  async usage(refresh = false): Promise<AiUsageResponse> {
    const host = this.d.host;
    const [engines, probe] = await Promise.all([
      this.engines(),
      host?.agentUsage ? host.agentUsage(refresh).catch(() => null) : Promise.resolve(undefined),
    ]);
    return buildUsage(engines, probe, this.cooling, this.now());
  }

  /**
   * Runs a template. `vars` are fenced into the prompt. Cached unless `fresh` (e.g. "Ask again" with a new question
   * is a different prompt anyway; `fresh` is for a deliberate re-roll).
   */
  async run<T extends AiTemplate>(
    template: T,
    vars: Readonly<Record<string, string>>,
    opts: { tier?: AiFeatureTier; fresh?: boolean; agent?: PinnedAgent; images?: AiImage[] } = {},
  ): Promise<{ output: AiOutput<T>; cached: boolean; engine: string; generatedBy: AiGeneratedBy }> {
    const tiers = this.d.tiers?.();
    const featureTier = opts.tier ?? featureTierOf(tiers, template);
    const tier = providerTier(featureTier);
    const models = this.d.models?.() ?? {};
    const providersCfg = this.d.providersConfig?.();
    // An agent picked for this one call replaces Settings' choice for it.
    // `claude` (CLI or API key) keeps the automatic engine; any other agent is pinned by its CLI engine.
    // A call's own pick wins; else the agent picked next to the text box the request came from (`agentPin.ts`).
    const pin = currentPin();
    const pinned: PinnedAgent | undefined = opts.agent
      ? {
          ...opts.agent,
          accountId:
            opts.agent.accountId ?? (pin?.kind === opts.agent.kind ? pin.accountId : undefined),
        }
      : pin;
    const choice: AiModelChoice = pinned
      ? {
          ...(pinned.kind === 'claude' ? {} : { engine: engineOf(pinned.kind) }),
          ...(pinned.model ? { model: pinned.model } : {}),
        }
      : (models[template] ?? models.default ?? {});
    // The feature's own choice (or the pinned agent) wins; the old "Default" row only fills in under the tier's choice.
    const own: AiModelChoice = pinned ? choice : (models[template] ?? {});
    const legacy: AiModelChoice = pinned || models[template] ? {} : (models.default ?? {});
    // A choice applies to its agent; with no agent chosen, to the Claude engines.
    const appliesTo = (c: AiModelChoice, engine: AiEngine): boolean =>
      c.engine ? c.engine === engine : claudeModels(engine);
    const effortApplies = (c: AiModelChoice, engine: AiEngine): boolean =>
      !c.engine || c.engine === engine;
    /** The user's model for an engine: the feature's own, the tier's, the old default; undefined = built-in. */
    const chosenModel = (engine: AiEngine): string | undefined =>
      (own.model && appliesTo(own, engine) ? own.model : undefined) ??
      tierPref(tiers, featureTier, engine).model ??
      (legacy.model && appliesTo(legacy, engine) ? legacy.model : undefined);
    const modelFor = (engine: AiEngine): string =>
      chosenModel(engine) ?? builtInModel(engine, tier, providersCfg);
    const builtIn = (engine: AiEngine): string => builtInModel(engine, tier, providersCfg);
    // Effort is a flag only some agents take (Cursor's effort is part of its model id). Unset = the tier's built-in.
    const effortFor = (engine: AiEngine): AgentEffort | undefined =>
      takesEffort(engine)
        ? ((own.effort && effortApplies(own, engine) ? own.effort : undefined) ??
          tierPref(tiers, featureTier, engine).effort ??
          (legacy.effort && effortApplies(legacy, engine) ? legacy.effort : undefined))
        : undefined;
    const by = (engine: AiEngine): AiGeneratedBy => {
      const effort = effortFor(engine);
      return { engine, model: modelFor(engine), ...(effort ? { effort } : {}) };
    };
    const rendered = renderTemplate(template, vars, this.d.prompts?.()[template]);
    // Appended to the prompt text so every engine and user override gets it, and the cache key splits per language.
    const langNote = AI_ENGLISH_TEMPLATES.has(template)
      ? ''
      : aiLanguageNote(this.d.language?.() ?? 'en');
    const prompt = langNote ? `${rendered}\n\n${langNote}` : rendered;
    // Automatic choice keeps the original key (Claude's model). A pinned engine keys on that engine and its model, so
    // a pinned Cursor answer is cached too and never mixed up with a Claude one.
    const keyEngine = choice.engine ?? 'claude_cli';
    const keyModel = choice.engine
      ? `${choice.engine}:${modelFor(keyEngine)}`
      : modelFor(keyEngine);
    // An effort chosen in Settings is part of the key; without one the key stays as it was (existing cache hits).
    const chosenEffort = effortFor(keyEngine);
    const keyEffort = chosenEffort ? `@${chosenEffort}` : '';
    const keyHash = createHash('sha256').update(`${template}\n${keyModel}${keyEffort}\n${prompt}`);
    // Images are part of what was asked: the same text with another screenshot is another answer.
    for (const img of opts.images ?? []) keyHash.update(`\n${img.mediaType}:${img.dataBase64}`);
    const key = keyHash.digest('hex');
    if (!opts.fresh) {
      const hit = this.d.store.db.select().from(aiCache).where(eq(aiCache.key, key)).get();
      if (hit) {
        const p = AI_OUTPUT_SCHEMAS[template].safeParse(hit.value);
        if (p.success) {
          return {
            output: p.data as AiOutput<T>,
            cached: true,
            engine: hit.engine,
            generatedBy: { ...by(hit.engine as AiEngine), at: hit.createdAt },
          };
        }
      }
    }
    let chained = [...(await this.chain())];
    // Once every account of a picked agent is spent, the rest of the chain may answer (auto mode only).
    let afterSpent: AiProvider[] = [];
    // A picked agent is the only one asked: no fallback to another (maybe cooling) engine whose error would hide its own.
    if (pinned) {
      const pinnedKind = pinned.kind;
      afterSpent =
        this.d.accounts?.policy(pinnedKind).autoSwitch === 'auto'
          ? chained.filter(
              (p) =>
                kindOf(p.engine) !== pinnedKind &&
                !(pinnedKind === 'claude' && claudeModels(p.engine)),
            )
          : [];
      const claude = pinned.kind === 'claude';
      chained = chained.filter((p) =>
        claude ? claudeModels(p.engine) : p.engine === engineOf(pinned.kind),
      );
      if (chained.length === 0) {
        throw new AiError(
          'ai_unavailable',
          claude
            ? 'Claude is not available: log in to the Claude CLI on the Mac or set ANTHROPIC_API_KEY, or pick another agent.'
            : `${AGENT_LABELS[pinned.kind]} is not available: install and log in to its CLI on the Mac, or pick another agent.`,
        );
      }
    }
    if (choice.engine)
      chained.sort((a, b) => +(b.engine === choice.engine) - +(a.engine === choice.engine));
    // A cooling engine goes last, so it is asked only when nothing else answers.
    // With images only the engines that read them are asked: another one would refuse and be cooled for it.
    if (opts.images?.length) {
      chained = chained.filter((p) => engineReadsImages(p.engine));
      afterSpent = afterSpent.filter((p) => engineReadsImages(p.engine));
      if (chained.length === 0) {
        throw new AiError(
          'ai_unavailable',
          pinned
            ? `${AGENT_LABELS[pinned.kind]} cannot read images: pick Claude or Codex, or send the question without them.`
            : 'No agent that reads images is available (Claude or Codex): send the question without them.',
        );
      }
    }
    const now = this.now();
    const cool = (p: AiProvider) => (this.cooling.get(p.engine) ?? 0) > now;
    const providers = [...chained.filter((p) => !cool(p)), ...chained.filter(cool)];
    const extra = new Set(afterSpent);
    let handedOff = false;
    providers.push(...afterSpent.filter((p) => !cool(p)));
    if (providers.length === 0) {
      throw new AiError(
        'ai_unavailable',
        'No AI engine: install and log in to a coding agent CLI on the Mac (Claude, Cursor, Antigravity), or set ANTHROPIC_API_KEY.',
      );
    }
    const schema = AI_OUTPUT_SCHEMAS[template];
    let failure: unknown;
    for (const provider of providers) {
      // The engines after a picked agent answer only when its accounts are all spent.
      if (extra.has(provider) && !handedOff) break;
      const started = this.now();
      let output: AiOutput<T>;
      let fallbackFrom: string | undefined;
      let answeredBy: Pick<AiGeneratedBy, 'account' | 'switchedFrom'> = {};
      const ask = async (model: string) => {
        const r = await rotateAccounts(
          this.d.accounts,
          provider.engine,
          pinned?.accountId,
          async (account) =>
            (await provider.complete({
              template,
              prompt,
              schema,
              tier,
              model,
              effort: effortFor(provider.engine),
              ...(account ? { account } : {}),
              ...(opts.images?.length ? { images: opts.images } : {}),
            })) as AiOutput<T>,
        );
        answeredBy = {
          ...(r.account ? { account: r.account } : {}),
          ...(r.switchedFrom.length > 0 ? { switchedFrom: r.switchedFrom } : {}),
        };
        return r.value;
      };
      try {
        const chosen = modelFor(provider.engine);
        try {
          output = await ask(chosen);
        } catch (e) {
          // The chosen model was refused (outside the plan, unknown id): answer on the built-in one and say so.
          const fallback = builtIn(provider.engine);
          if (!isModelUnavailable(e) || chosen === fallback) throw e;
          this.d.log.warn(
            {
              engine: provider.engine,
              template,
              model: chosen,
              fallback,
              why: modelUnavailableReason(e),
            },
            'ai model refused, using the default',
          );
          fallbackFrom = chosen;
          output = await ask(fallback);
        }
        const problem = aiOutputProblem(template, output);
        if (problem) throw new AiError('ai_bad_output', problem);
      } catch (e) {
        // A refusal is the model's decision, not an outage: it is not routed around.
        if (e instanceof AiError && e.code === 'ai_refused') throw e;
        failure = e;
        // Bad output is about this answer, not the engine; anything else cools the engine for a while. Spent accounts
        // rest on their own clock (`AgentAccountService`), so the engine is back the moment one of them is.
        if (e instanceof AccountsSpentError) {
          if (!extra.has(provider)) handedOff = true;
          const next = providers[providers.indexOf(provider) + 1];
          const nextKind = next ? kindOf(next.engine) : null;
          if (nextKind && nextKind !== 'hermes' && nextKind !== e.kind)
            this.d.accounts?.handedToAgent(e.kind, nextKind, 'oneshot');
        } else if (!(e instanceof AiError && e.code === 'ai_bad_output')) {
          this.cooling.set(provider.engine, this.now() + ENGINE_COOLDOWN_MS);
        }
        this.d.log.warn(
          { engine: provider.engine, template, err: (e as Error).message },
          'ai engine failed',
        );
        continue;
      }
      this.d.log.info(
        { engine: provider.engine, template, promptChars: prompt.length, ms: this.now() - started },
        'ai run',
      );
      this.cooling.delete(provider.engine);
      // A fallback from an agent without `cacheAsFallback` (Cursor, Antigravity) is not cached: the same prompt gets
      // Opus again once Claude is back. That agent chosen in Settings is the answer the user wants, so it is.
      // A fallback answer is not cached under the chosen model's key: the user should see the notice again until the
      // setting is fixed.
      if (fallbackFrom) {
        return {
          output,
          cached: false,
          engine: provider.engine,
          generatedBy: {
            engine: provider.engine,
            model: builtIn(provider.engine),
            ...(effortFor(provider.engine) ? { effort: effortFor(provider.engine) } : {}),
            fallbackFrom,
            ...answeredBy,
            at: this.now(),
          },
        };
      }
      const kind = kindOf(provider.engine);
      if (!kind || ENGINE_CAPS[kind].cacheAsFallback || choice.engine === provider.engine)
        this.remember(key, template, provider.engine, output);
      return {
        output,
        cached: false,
        engine: provider.engine,
        generatedBy: { ...by(provider.engine), ...answeredBy, at: this.now() },
      };
    }
    throw failure;
  }

  private remember(key: string, template: AiTemplate, engine: string, value: unknown): void {
    try {
      this.d.store.db
        .insert(aiCache)
        .values({ key, template, engine, value, createdAt: this.now() })
        .onConflictDoUpdate({
          target: aiCache.key,
          set: { value, engine, createdAt: this.now() },
        })
        .run();
    } catch (e) {
      this.d.log.warn({ err: (e as Error).message }, 'ai cache write failed');
    }
  }
}
