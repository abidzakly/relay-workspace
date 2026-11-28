import { spawnSync } from 'node:child_process';
import { AI_CONCISE_STYLE } from '@relay/shared';
import { launchSpec } from '../../util/platform';
import { runJsonCli, type CliOutput } from './claudeCli';
import { CockpitHostError, type AiRunRequest } from './host';

/**
 * `agy -p` (Google Antigravity CLI) as a one-shot AI engine. Read-only: the prompt holds untrusted diffs, so the run
 * has no write or shell tools (`READ_ONLY_ARGS`) and is told not to use any tools. Login is Google's browser login
 * (kept in the keyring) or `GEMINI_API_KEY`; Relay never sets either.
 */

export const ANTIGRAVITY_BIN = process.env.ANTIGRAVITY_BIN?.trim() || 'agy';
/** No model pinned: agy picks its own default (its model list changes, so Relay does not hard-code one). */
export const ANTIGRAVITY_MODEL = 'default';

/**
 * Denies the tools that change anything or reach out, for this run only: `--settings` is "never saved", so the user's
 * own `~/.gemini/antigravity-cli/settings.json` is never touched. `--mode plan` alone is not read-only in agy, so these
 * rules are what keep a run read-only (measured: a denied `write_file` / `run_command` fails with "Permission denied
 * … Matches user-configured deny rule" and nothing is written).
 */
export const ANTIGRAVITY_READ_ONLY_SETTINGS = {
  permissions: { deny: ['write_file(*)', 'command(*)', 'mcp(*)', 'execute_url(*)'] },
};
const READ_ONLY_ARGS = ['--settings', JSON.stringify(ANTIGRAVITY_READ_ONLY_SETTINGS)];

type Availability = { available: boolean; reason: string | null };
let cached: Availability | undefined;
let login: { at: number; value: Availability } | undefined;
const LOGIN_TTL_MS = 10 * 60_000;

/** The CLI is installed and logged in. The login check is a tiny real prompt (agy has no status command), cached. */
export function antigravityAvailability(refresh = false): Availability {
  if (refresh) {
    cached = undefined;
    login = undefined;
  }
  if (!cached) {
    const l = launchSpec(ANTIGRAVITY_BIN, ['--version']);
    const r = spawnSync(l.file, l.args, {
      encoding: 'utf8',
      timeout: 15_000,
      windowsVerbatimArguments: l.windowsVerbatimArguments,
    });
    cached =
      r.status === 0
        ? { available: true, reason: null }
        : {
            available: false,
            reason: `${ANTIGRAVITY_BIN} --version failed (is the Antigravity CLI installed?)`,
          };
  }
  if (!cached.available) return cached;
  if (!login || Date.now() - login.at > LOGIN_TTL_MS) {
    const l = launchSpec(ANTIGRAVITY_BIN, [
      '-p=Reply with ok',
      '--output-format',
      'json',
      ...READ_ONLY_ARGS,
    ]);
    const r = spawnSync(l.file, l.args, {
      encoding: 'utf8',
      timeout: 45_000,
      windowsVerbatimArguments: l.windowsVerbatimArguments,
    });
    const text = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
    login = {
      at: Date.now(),
      value: /authentication required|not (logged|signed) in|login required/i.test(text)
        ? {
            available: false,
            reason: 'The Antigravity CLI is not logged in: run `agy` on the Mac and sign in.',
          }
        : { available: true, reason: null },
    };
  }
  return login.value;
}

/** Same instruction Cursor gets: the prompt holds everything, so no tool calls (each one is another round trip). */
const NO_TOOLS = `Answer directly from this message: everything you need is in it. Do NOT call any tools (no file reads, searches or shell).
${AI_CONCISE_STYLE}

`;

const MODEL_ID = /^[a-z0-9.-]{1,64}$/i;

/** A `result` payload, the same shape as agy's `--output-format json` envelope. */
interface AgyResult {
  status?: unknown;
  response?: unknown;
  error?: unknown;
}

function resultText(e: AgyResult, stderr: string): string {
  if (e.status !== 'SUCCESS') {
    const raw =
      typeof e.error === 'string'
        ? e.error
        : e.error && typeof e.error === 'object' && 'message' in e.error
          ? String((e.error as { message: unknown }).message)
          : stderr;
    const why = raw.replace(/\s+/g, ' ').trim().slice(0, 200);
    throw new CockpitHostError(
      'ai_failed',
      `antigravity reported an error${typeof e.status === 'string' ? ` (${e.status})` : ''}${why ? `: ${why}` : ''}`,
    );
  }
  if (typeof e.response !== 'string') throw new CockpitHostError('ai_bad_output', 'no result text');
  return e.response;
}

/**
 * `--output-format stream-json`: one event per line (`init`, `step_update`…, `result`); the `result` event holds the
 * answer. Exported for tests.
 */
export function parseAntigravityStream(out: CliOutput): string {
  let result: AgyResult | undefined;
  for (const line of out.stdout.split('\n')) {
    if (!line.trim()) continue;
    try {
      const ev = JSON.parse(line) as { event?: unknown; result?: AgyResult };
      if (ev.event === 'result' && ev.result) result = ev.result;
    } catch {
      /* a non-JSON line (a warning): skipped */
    }
  }
  if (!result) {
    const why = out.stderr.trim().split('\n')[0]?.slice(0, 200);
    throw new CockpitHostError(
      'ai_bad_output',
      `antigravity printed no result${why ? `: ${why}` : ''}`,
    );
  }
  return resultText(result, out.stderr);
}

/**
 * The prompt goes in as one stream-json `user` message on stdin: `-p` takes the prompt only as an argument, which is
 * too small for a diff, and agy has no other way to read it from stdin.
 */
export function runAntigravityCli(
  req: Pick<AiRunRequest, 'prompt' | 'timeoutMs' | 'effort'> & { model?: string | undefined },
): Promise<{ text: string }> {
  const model =
    req.model && req.model !== ANTIGRAVITY_MODEL && MODEL_ID.test(req.model)
      ? ['--model', req.model]
      : [];
  const effort = req.effort ? ['--effort', req.effort] : [];
  const message = JSON.stringify({
    event: 'user',
    message: { content: NO_TOOLS + req.prompt },
  });
  return runJsonCli(
    'antigravity',
    ANTIGRAVITY_BIN,
    [
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--print-timeout',
      `${Math.ceil(req.timeoutMs / 1000)}s`,
      ...READ_ONLY_ARGS,
      ...model,
      ...effort,
    ],
    { ...req, prompt: `${message}\n` },
    parseAntigravityStream,
  );
}
