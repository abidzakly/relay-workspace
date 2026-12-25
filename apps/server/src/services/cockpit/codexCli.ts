import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { AI_CONCISE_STYLE } from '@relay/shared';
import { launchSpec } from '../../util/platform';
import { currentEnv } from './accountHome';
import { runJsonCli, type CliOutput } from './claudeCli';
import { CockpitHostError, type AiRunRequest } from './host';

/**
 * `codex exec` (OpenAI Codex CLI) as a one-shot AI engine. Read-only: `--sandbox read-only` (the prompt holds untrusted
 * diffs), no saved session (`--ephemeral`), and none of the user's own config or exec-policy rules
 * (`--ignore-user-config` keeps the login, which lives in `CODEX_HOME`). Login is `codex login` (ChatGPT or an API key);
 * Relay never sets a key.
 */

export const CODEX_BIN = process.env.CODEX_BIN?.trim() || 'codex';
/** No model pinned: Codex picks its own default for the login. */
export const CODEX_MODEL = 'default';

type Availability = { available: boolean; reason: string | null };
let cached: Availability | undefined;

function run(args: string[]): { status: number | null; out: string } {
  const l = launchSpec(CODEX_BIN, args);
  const r = spawnSync(l.file, l.args, {
    encoding: 'utf8',
    timeout: 15_000,
    windowsVerbatimArguments: l.windowsVerbatimArguments,
    env: currentEnv(),
  });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

/** The CLI is installed (`codex --version`) and logged in (`codex login status` exits 0). */
export function codexAvailability(refresh = false): Availability {
  if (refresh) cached = undefined;
  if (cached) return cached;
  if (run(['--version']).status !== 0) {
    cached = {
      available: false,
      reason: `${CODEX_BIN} --version failed (is the Codex CLI installed?)`,
    };
  } else if (run(['login', 'status']).status !== 0) {
    cached = {
      available: false,
      reason: 'The Codex CLI is not logged in: run `codex login` on the Mac.',
    };
  } else {
    cached = { available: true, reason: null };
  }
  return cached;
}

/** How Codex is logged in, e.g. "ChatGPT" or "API key", from `codex login status`; null when unknown. */
export function codexAuthMethod(): string | null {
  const r = run(['login', 'status']);
  if (r.status !== 0) return null;
  return /chatgpt/i.test(r.out) ? 'ChatGPT' : /api key/i.test(r.out) ? 'API key' : null;
}

/**
 * The models the Codex login may use, from the CLI's own cache (`$CODEX_HOME/models_cache.json`, written by Codex):
 * Codex has no command that lists them. Hidden entries (internal reviewers) are left out. Null when unreadable.
 */
export function codexModels(): { id: string; label: string }[] | null {
  const home = currentEnv().CODEX_HOME?.trim() || join(homedir(), '.codex');
  try {
    const raw = JSON.parse(readFileSync(join(home, 'models_cache.json'), 'utf8')) as {
      models?: { slug?: unknown; display_name?: unknown; visibility?: unknown }[];
    };
    const out = (raw.models ?? [])
      .filter((m) => typeof m.slug === 'string' && m.visibility === 'list')
      .map((m) => ({
        id: m.slug as string,
        label: typeof m.display_name === 'string' ? m.display_name : (m.slug as string),
      }))
      .filter((m) => /^[a-z0-9][a-z0-9.-]{0,63}$/i.test(m.id));
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

/** The prompt already holds everything: no tool calls (each one is another round trip). */
const NO_TOOLS = `Answer directly from this message: everything you need is in it. Do NOT call any tools (no file reads, searches or shell).
${AI_CONCISE_STYLE}

`;

const MODEL_ID = /^[a-z0-9.-]{1,64}$/i;

type Json = Record<string, unknown>;
const rec = (v: unknown): Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {};

/**
 * `--json` events, one per line: the answer is the last `item.completed` with an `agent_message`; `turn.failed` or a
 * top-level `error` means it failed (e.g. "The 'x' model is not supported when using Codex with a ChatGPT account").
 * Exported for tests.
 */
export function parseCodexEvents(out: CliOutput): string {
  let text: string | null = null;
  let failure: string | null = null;
  for (const line of out.stdout.split('\n')) {
    if (!line.trim()) continue;
    let e: Json;
    try {
      e = rec(JSON.parse(line));
    } catch {
      continue;
    }
    if (e.type === 'item.completed') {
      const item = rec(e.item);
      if (item.type === 'agent_message' && typeof item.text === 'string') text = item.text;
    } else if (e.type === 'turn.failed') {
      const m = rec(e.error).message;
      if (typeof m === 'string') failure = m;
    } else if (e.type === 'error' && typeof e.message === 'string') {
      failure ??= e.message;
    }
  }
  if (failure) {
    throw new CockpitHostError(
      'ai_failed',
      `codex reported an error: ${failure.replace(/\s+/g, ' ').trim().slice(0, 200)}`,
    );
  }
  if (text === null) {
    const why = out.stderr.trim().split('\n')[0]?.slice(0, 200);
    throw new CockpitHostError('ai_bad_output', `codex printed no answer${why ? `: ${why}` : ''}`);
  }
  return text;
}

const IMAGE_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

/**
 * Images go to `codex exec` as files (`-i <file>`, as in Cockpit sessions): written to a private temp folder for the
 * run and removed after it.
 */
export async function runCodexCli(
  req: Pick<AiRunRequest, 'prompt' | 'timeoutMs' | 'effort' | 'images'> & {
    model?: string | undefined;
  },
): Promise<{ text: string }> {
  const model =
    req.model && req.model !== CODEX_MODEL && MODEL_ID.test(req.model) ? ['-m', req.model] : [];
  const effort = req.effort ? ['-c', `model_reasoning_effort="${req.effort}"`] : [];
  const dir = req.images?.length ? await mkdtemp(join(tmpdir(), 'relay-codex-img-')) : null;
  try {
    const images: string[] = [];
    for (const [i, img] of (req.images ?? []).entries()) {
      const file = join(dir!, `image-${i + 1}.${IMAGE_EXT[img.mediaType] ?? 'png'}`);
      await writeFile(file, Buffer.from(img.dataBase64, 'base64'), { mode: 0o600 });
      images.push('-i', file);
    }
    return await runJsonCli(
      'codex',
      CODEX_BIN,
      [
        'exec',
        '--json',
        '--sandbox',
        'read-only',
        '--skip-git-repo-check',
        '--ephemeral',
        '--ignore-user-config',
        '--ignore-rules',
        ...model,
        ...effort,
        ...images,
        '-',
      ],
      { prompt: NO_TOOLS + req.prompt, timeoutMs: req.timeoutMs },
      parseCodexEvents,
    );
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
