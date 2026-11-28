import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  AI_CONCISE_STYLE,
  type HermesCatalog,
  type HermesLoginState,
  type HermesModel,
} from '@relay/shared';
import { launchSpec } from '../../util/platform';
import { runJsonCli, type CliOutput } from './claudeCli';
import { CockpitHostError, type AiRunRequest } from './host';

/**
 * Hermes Agent (Nous Research, `hermes`) as a one-shot AI engine. Hermes talks to many providers (Nous Portal,
 * OpenRouter, Z.ai, DeepSeek, …); Relay picks `provider:model` and passes both. Read-only by construction: the run gets
 * only the `todo` toolset (no file, terminal, browser or code tools: measured, a request to write a file or run a
 * command finds no such tool), and `--ignore-user-config --ignore-rules` keep the user's MCP servers, plugins and
 * AGENTS.md out. Hermes keeps one gateway process per profile that inherits the environment of whoever started it, so
 * nothing here relies on per-run environment variables, and Relay's own secrets are never passed to it.
 */

export const HERMES_BIN = process.env.HERMES_BIN?.trim() || 'hermes';
/** No model pinned: Hermes' own default (`hermes model`), read from its config and passed explicitly. */
export const HERMES_MODEL = 'default';

/** Relay's secrets never reach Hermes: its gateway may outlive this run and keep the environment it started with. */
const DROP_ENV =
  /^(MASTER_KEY|HOST_AGENT_TOKEN|VAPID_PRIVATE_KEY|NTFY_TOPIC|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|HERMES_YOLO_MODE)$/;
export function hermesEnv(parent: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(parent)) if (v !== undefined && !DROP_ENV.test(k)) env[k] = v;
  return env;
}

const hermesHome = () => process.env.HERMES_HOME?.trim() || join(homedir(), '.hermes');

function run(
  args: string[],
  timeout = 20_000,
  input?: string,
): { status: number | null; out: string } {
  const l = launchSpec(HERMES_BIN, args);
  const r = spawnSync(l.file, l.args, {
    encoding: 'utf8',
    timeout,
    windowsVerbatimArguments: l.windowsVerbatimArguments,
    env: hermesEnv(),
    ...(input !== undefined ? { input } : {}),
  });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

/** `hermes auth list`: `nous (1 credentials):` lines. Exported for tests. */
export function parseHermesAuthList(text: string): { id: string; credentials: number }[] {
  const out: { id: string; credentials: number }[] = [];
  for (const line of text.split('\n')) {
    const m = /^([a-z0-9][a-z0-9._-]*) \((\d+) credentials?\):/i.exec(line.trim());
    if (m && Number(m[2]) > 0) out.push({ id: m[1]!, credentials: Number(m[2]) });
  }
  return out;
}

/** `hermes config get model`: `default: x`, `provider: y`. Exported for tests. */
export function parseHermesModelConfig(text: string): { provider: string; model: string } | null {
  const model = /^\s*default:\s*(\S+)\s*$/m.exec(text)?.[1];
  const provider = /^\s*provider:\s*(\S+)\s*$/m.exec(text)?.[1];
  return model && provider ? { provider, model } : null;
}

type Availability = { available: boolean; reason: string | null };
let cached:
  | { at: number; value: Availability; defaults: { provider: string; model: string } | null }
  | undefined;
const TTL_MS = 60_000;

function probe(refresh: boolean) {
  if (!refresh && cached && Date.now() - cached.at < TTL_MS) return cached;
  let value: Availability;
  let defaults: { provider: string; model: string } | null = null;
  if (run(['--version']).status !== 0) {
    value = {
      available: false,
      reason: `${HERMES_BIN} --version failed (is Hermes Agent installed?)`,
    };
  } else {
    const providers = parseHermesAuthList(run(['auth', 'list']).out);
    defaults = parseHermesModelConfig(run(['config', 'get', 'model']).out);
    value =
      providers.length === 0
        ? {
            available: false,
            reason: 'Hermes has no provider login or key: add one in Settings > AI.',
          }
        : !defaults
          ? { available: false, reason: 'Hermes has no default model: pick one in Settings > AI.' }
          : { available: true, reason: null };
  }
  cached = { at: Date.now(), value, defaults };
  return cached;
}

/** Installed, with at least one provider login or key, and a default model. */
export function hermesAvailability(refresh = false): Availability {
  return probe(refresh).value;
}

/** Forgets the cached state, e.g. after a login or a key change. */
export function forgetHermesState(): void {
  cached = undefined;
}

/** `provider:model` → its parts; the provider is everything before the first `:`. */
export function splitHermesModel(id: string): { provider: string; model: string } | null {
  const at = id.indexOf(':');
  if (at <= 0 || at === id.length - 1) return null;
  const provider = id.slice(0, at);
  const model = id.slice(at + 1);
  return /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(provider) &&
    /^[a-z0-9][a-z0-9._:/@+-]{0,159}$/i.test(model)
    ? { provider, model }
    : null;
}

const NO_TOOLS = `Answer directly from this message: everything you need is in it. Do NOT call any tools.
${AI_CONCISE_STYLE}

`;

/** `--format stream-json`: the `result` record holds the answer and the exit code. Exported for tests. */
export function parseHermesStream(out: CliOutput): string {
  let result: { exit_code?: unknown; text?: unknown; error?: unknown } | null = null;
  for (const line of out.stdout.split('\n')) {
    if (!line.startsWith('{')) continue;
    try {
      const e = JSON.parse(line) as {
        type?: unknown;
        exit_code?: unknown;
        text?: unknown;
        error?: unknown;
      };
      if (e.type === 'result') result = e;
    } catch {
      /* a non-JSON line: skipped */
    }
  }
  if (!result) {
    const why = out.stderr.trim().split('\n')[0]?.slice(0, 200);
    throw new CockpitHostError('ai_bad_output', `hermes printed no result${why ? `: ${why}` : ''}`);
  }
  const text = typeof result.text === 'string' ? result.text : '';
  if (result.exit_code !== 0) {
    const why = (typeof result.error === 'string' && result.error) || text;
    throw new CockpitHostError(
      'ai_failed',
      `hermes reported an error: ${why.replace(/\s+/g, ' ').trim().slice(0, 200) || `exit ${String(result.exit_code)}`}`,
    );
  }
  return text;
}

export function runHermesCli(
  req: Pick<AiRunRequest, 'prompt' | 'timeoutMs' | 'effort'> & { model?: string | undefined },
): Promise<{ text: string }> {
  const picked = req.model && req.model !== HERMES_MODEL ? splitHermesModel(req.model) : null;
  const target = picked ?? probe(false).defaults;
  if (!target) {
    return Promise.reject(
      new CockpitHostError(
        'ai_unavailable',
        'Hermes has no default model: pick one in Settings > AI.',
        409,
      ),
    );
  }
  return runJsonCli(
    'hermes',
    HERMES_BIN,
    [
      'chat',
      '--query-file',
      '-',
      '--oneshot',
      '--format',
      'stream-json',
      '-t',
      'todo',
      '--ignore-rules',
      '--ignore-user-config',
      '--source',
      'tool',
      '--max-turns',
      '3',
      '--provider',
      target.provider,
      '-m',
      target.model,
      ...(req.effort ? ['--reasoning', req.effort] : []),
    ],
    { ...req, prompt: NO_TOOLS + req.prompt },
    parseHermesStream,
    hermesEnv(),
  );
}

// ───────────────────────────── model catalog ─────────────────────────────

type Json = Record<string, unknown>;
const readJson = (file: string): Json | null => {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Json;
  } catch {
    return null;
  }
};
const rec = (v: unknown): Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {};

/** Live `/v1/models` lists Hermes caches with each model's thinking levels, by provider. */
const CAPS_ENDPOINTS: Record<string, string> = {
  'https://inference-api.nousresearch.com/v1/models': 'nous',
  'https://openrouter.ai/api/v1/models': 'openrouter',
};

/**
 * Every model of every provider Hermes has a login or key for, read from Hermes' own caches (nothing is written):
 * the live model lists with their thinking levels (`cache/reasoning_caps.json`) for Nous Portal and OpenRouter, and
 * the models.dev catalog (`models_dev_cache.json`) for the API-key providers. Null when Hermes is missing.
 */
export function hermesCatalog(): HermesCatalog | null {
  const state = probe(false);
  if (state.value.reason?.includes('--version failed')) return null;
  const providers = parseHermesAuthList(run(['auth', 'list']).out);
  const has = new Set(providers.map((p) => p.id));
  const home = hermesHome();
  const models: HermesModel[] = [];
  const seen = new Set<string>();
  const add = (m: HermesModel) => {
    if (seen.has(m.id) || !splitHermesModel(m.id)) return;
    seen.add(m.id);
    models.push(m);
  };
  const caps = readJson(join(home, 'cache', 'reasoning_caps.json')) ?? {};
  for (const [endpoint, provider] of Object.entries(CAPS_ENDPOINTS)) {
    if (!has.has(provider)) continue;
    for (const [model, c] of Object.entries(rec(rec(caps[endpoint]).caps))) {
      const cap = rec(c);
      add({
        id: `${provider}:${model}`,
        label: model,
        provider,
        efforts: Array.isArray(cap.supported_efforts)
          ? cap.supported_efforts.filter((e): e is string => typeof e === 'string')
          : [],
        vision: cap.supports_vision === true,
        free: model.endsWith(':free'),
      });
    }
  }
  const dev = readJson(join(home, 'models_dev_cache.json')) ?? {};
  for (const provider of has) {
    if (Object.values(CAPS_ENDPOINTS).includes(provider)) continue;
    for (const [model, m] of Object.entries(rec(rec(dev[provider]).models))) {
      const info = rec(m);
      add({
        id: `${provider}:${model}`,
        label: typeof info.name === 'string' ? info.name : model,
        provider,
        efforts: [],
        vision: info.attachment === true,
        free: false,
      });
    }
  }
  const d = state.defaults;
  return { defaultId: d ? `${d.provider}:${d.model}` : null, providers, models };
}

// ───────────────────────────── logins and keys ─────────────────────────────

/** Providers Hermes can take an API key for, from its models.dev catalog: id, name and the key variable it reads. */
export function hermesKeyProviders(): { id: string; name: string }[] {
  const dev = readJson(join(hermesHome(), 'models_dev_cache.json')) ?? {};
  return Object.entries(dev)
    .map(([id, p]) => ({
      id,
      name: typeof rec(p).name === 'string' ? (rec(p).name as string) : id,
    }))
    .filter((p) => /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(p.id))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const PROVIDER_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

/**
 * Adds an API key to Hermes' own credential pool (`hermes auth add <provider> --type api-key`), so the `hermes` CLI can
 * use it too. The key goes in on stdin (Hermes' secure prompt), never in the command line; Relay does not keep it.
 */
export function hermesAddKey(provider: string, key: string): void {
  if (!PROVIDER_RE.test(provider))
    throw new CockpitHostError('validation', 'invalid provider', 422);
  const r = run(['auth', 'add', provider, '--type', 'api-key'], 30_000, `${key}\n`);
  forgetHermesState();
  if (r.status !== 0) {
    throw new CockpitHostError(
      'hermes_failed',
      `hermes auth add failed: ${r.out.replace(/\s+/g, ' ').trim().slice(0, 200)}`,
      409,
    );
  }
}

/** Logs a provider out of Hermes and clears its stored credentials (`hermes auth logout <provider>`). */
export function hermesLogout(provider: string): void {
  if (!PROVIDER_RE.test(provider))
    throw new CockpitHostError('validation', 'invalid provider', 422);
  const r = run(['auth', 'logout', provider], 30_000);
  forgetHermesState();
  if (r.status !== 0) {
    throw new CockpitHostError(
      'hermes_failed',
      `hermes auth logout failed: ${r.out.replace(/\s+/g, ' ').trim().slice(0, 200)}`,
      409,
    );
  }
}

// ───────────────────────────── OAuth login (device code) ─────────────────────────────

const logins = new Map<string, HermesLoginState & { child: ReturnType<typeof spawn> | null }>();
const LOGIN_TIMEOUT_MS = 10 * 60_000;
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, 'g');

/**
 * Starts `hermes auth add <provider> --no-browser` (an OAuth device-code login, e.g. Nous Portal). Hermes prints a URL
 * and a code; Relay shows them, the user signs in in their browser, and the process ends on its own. Polled with
 * `hermesLoginState`. One login at a time per provider.
 */
export function hermesStartLogin(provider: string): HermesLoginState {
  if (!PROVIDER_RE.test(provider))
    throw new CockpitHostError('validation', 'invalid provider', 422);
  for (const l of logins.values()) {
    if (l.provider === provider && !l.done) return publicLogin(l);
  }
  const id = randomUUID();
  const l = launchSpec(HERMES_BIN, ['auth', 'add', provider, '--type', 'oauth', '--no-browser']);
  const child = spawn(l.file, l.args, {
    windowsVerbatimArguments: l.windowsVerbatimArguments,
    stdio: ['ignore', 'pipe', 'pipe'],
    // Python buffers a pipe: without this the URL and code would only arrive when the login ends.
    env: { ...hermesEnv(), PYTHONUNBUFFERED: '1' },
  });
  const state: HermesLoginState & { child: ReturnType<typeof spawn> | null } = {
    id,
    provider,
    output: '',
    url: null,
    code: null,
    done: false,
    ok: false,
    child,
  };
  const append = (d: Buffer) => {
    state.output = `${state.output}${d.toString('utf8').replace(ANSI, '')}`.slice(-8_000);
    state.url ??= /Open:\s*(https:\/\/\S+)/.exec(state.output)?.[1] ?? null;
    state.code ??= /enter code:\s*([A-Z0-9-]{4,20})/i.exec(state.output)?.[1] ?? null;
  };
  child.stdout?.on('data', append);
  child.stderr?.on('data', append);
  const timer = setTimeout(() => child.kill('SIGTERM'), LOGIN_TIMEOUT_MS);
  child.on('error', (e) => {
    state.output += `\n${e.message}`;
  });
  child.on('close', (code) => {
    clearTimeout(timer);
    state.done = true;
    state.ok = code === 0;
    state.child = null;
    forgetHermesState();
  });
  logins.set(id, state);
  return publicLogin(state);
}

function publicLogin(l: HermesLoginState): HermesLoginState {
  return {
    id: l.id,
    provider: l.provider,
    output: l.output,
    url: l.url,
    code: l.code,
    done: l.done,
    ok: l.ok,
  };
}

export function hermesLoginState(id: string): HermesLoginState {
  const l = logins.get(id);
  if (!l) throw new CockpitHostError('not_found', 'Unknown login.', 404);
  return publicLogin(l);
}

/** Stops a login the user gave up on. */
export function hermesCancelLogin(id: string): void {
  logins.get(id)?.child?.kill('SIGTERM');
}
