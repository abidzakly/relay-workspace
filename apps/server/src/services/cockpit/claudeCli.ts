import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AI_CONCISE_STYLE } from '@relay/shared';
import { killChild, launchSpec } from '../../util/platform';
import { currentEnv } from './accountHome';
import { CockpitHostError, type AiRunRequest } from './host';

/**
 * `claude -p --output-format json --model <m>` with the prompt on stdin. Uses the
 * user's existing Claude subscription: no API key. Runs in an empty folder so no project CLAUDE.md steers the answer.
 * The JSON envelope's `result` is the model's final text.
 */

export const CLAUDE_BIN = process.env.CLAUDE_BIN?.trim() || 'claude';
/** The model an agent session starts on, to work on tasks. The session's model picker can still change it. */
export const CLAUDE_SESSION_MODEL = 'claude-opus-5-5';
const MAX_OUTPUT = 4 * 1024 * 1024;

let cached: { available: boolean; reason: string | null } | undefined;

export function claudeAvailability(refresh = false): { available: boolean; reason: string | null } {
  if (refresh) cached = undefined;
  if (cached) return cached;
  const l = launchSpec(CLAUDE_BIN, ['--version']);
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
          reason: `${CLAUDE_BIN} --version failed (is the Claude CLI installed?)`,
        };
  return cached;
}

/** Envelope `{ result, is_error }` → text (Claude and Cursor print the same one). Exported for tests. */
export function parseClaudeEnvelope(stdout: string, name = 'claude'): string {
  let env: unknown;
  try {
    env = JSON.parse(stdout);
  } catch {
    throw new CockpitHostError('ai_bad_output', `${name} did not print JSON`);
  }
  const e = env as { result?: unknown; is_error?: unknown; subtype?: unknown };
  if (e.is_error === true) {
    // The CLI puts the cause (e.g. "You've hit your limit") in `result`; keep a short, single-line piece of it.
    const why =
      typeof e.result === 'string' ? e.result.replace(/\s+/g, ' ').trim().slice(0, 160) : '';
    throw new CockpitHostError(
      'ai_failed',
      `${name} reported an error${typeof e.subtype === 'string' ? ` (${e.subtype})` : ''}${why ? `: ${why}` : ''}`,
    );
  }
  if (typeof e.result !== 'string') throw new CockpitHostError('ai_bad_output', 'no result text');
  return e.result;
}

/**
 * A one-shot answer, not an agent session: no tools, no MCP servers, no user settings (hooks, plugins), no saved
 * session, and a one-line system prompt in place of Claude Code's own. Measured on a short prompt: about half the time
 * and a few hundred context tokens instead of about 30 000. Login (the subscription) is unaffected.
 */
const LEAN_ARGS = [
  '--tools',
  '',
  '--strict-mcp-config',
  '--setting-sources',
  '',
  '--no-session-persistence',
  '--system-prompt',
  `You are a precise assistant for code review and merge requests. Follow the user message exactly.\n${AI_CONCISE_STYLE}`,
];

export function runClaudeCli(req: AiRunRequest): Promise<{ text: string }> {
  if (!/^[a-z0-9.-]{1,64}$/.test(req.model)) {
    return Promise.reject(new CockpitHostError('ai_bad_model', 'invalid model id', 422));
  }
  const effort = req.effort ? ['--effort', req.effort] : [];
  if (req.images?.length) {
    // Images go in as content blocks of one stream-json user message; the answer is the `result` event.
    const message = {
      type: 'user',
      message: {
        role: 'user',
        content: [
          ...req.images.map((i) => ({
            type: 'image',
            source: { type: 'base64', media_type: i.mediaType, data: i.dataBase64 },
          })),
          { type: 'text', text: req.prompt },
        ],
      },
    };
    return runJsonCli(
      'claude',
      CLAUDE_BIN,
      [
        '-p',
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--verbose',
        '--model',
        req.model,
        ...LEAN_ARGS,
        ...effort,
      ],
      { prompt: `${JSON.stringify(message)}\n`, timeoutMs: req.timeoutMs },
      (o) => parseClaudeEnvelope(resultLine(o.stdout), 'claude'),
    );
  }
  return runJsonCli(
    'claude',
    CLAUDE_BIN,
    ['-p', '--output-format', 'json', '--model', req.model, ...LEAN_ARGS, ...effort],
    req,
  );
}

/** The `result` event of a stream-json run (the last one wins). */
function resultLine(stdout: string): string {
  const lines = stdout.split('\n').filter((l) => l.includes('"type":"result"'));
  const last = lines.at(-1);
  if (!last) throw new CockpitHostError('ai_bad_output', 'claude printed no result');
  return last;
}

let aiDir: string | undefined;
/**
 * An empty folder the CLIs run in. Not the temp dir itself: an agent CLI scans its working folder, and the temp dir
 * holds thousands of files (measured with the Cursor CLI: 32 s there, 15 s in an empty folder, same prompt).
 */
export function aiWorkDir(): string {
  if (!aiDir) {
    aiDir = join(tmpdir(), 'relay-ai');
    mkdirSync(aiDir, { recursive: true, mode: 0o700 });
  }
  return aiDir;
}

/** What a headless CLI printed, for a `runJsonCli` parser. */
export interface CliOutput {
  stdout: string;
  /** The first 2 KB of stderr. */
  stderr: string;
  code: number | null;
}

/**
 * Runs a headless agent CLI in an empty folder with the prompt on stdin; resolves with its answer text. `parse` reads
 * the CLI's output format (default: the Claude/Cursor JSON envelope) and throws `CockpitHostError` when it failed.
 */
export function runJsonCli(
  name: string,
  bin: string,
  args: string[],
  req: Pick<AiRunRequest, 'prompt' | 'timeoutMs'>,
  parse: (out: CliOutput) => string = (o) => parseClaudeEnvelope(o.stdout, name),
  env: NodeJS.ProcessEnv = currentEnv(),
): Promise<{ text: string }> {
  return new Promise((resolve, reject) => {
    const l = launchSpec(bin, args);
    const child = spawn(l.file, l.args, {
      windowsVerbatimArguments: l.windowsVerbatimArguments,
      cwd: aiWorkDir(),
      stdio: ['pipe', 'pipe', 'pipe'],
      env,
    });
    let out = '';
    let err = '';
    let size = 0;
    const timer = setTimeout(() => {
      killChild(child);
      reject(new CockpitHostError('ai_timeout', `${name} took too long`));
    }, req.timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d: string) => {
      size += d.length;
      if (size > MAX_OUTPUT) {
        killChild(child);
        return;
      }
      out += d;
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d: string) => {
      if (err.length < 2048) err += d;
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new CockpitHostError('ai_unavailable', `${name} could not start: ${e.message}`, 409));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 && out.trim() === '') {
        // The first line of stderr says why (e.g. Cursor's "Cannot use this model: x"); the rest is noise.
        const why = err.trim().split('\n')[0]?.slice(0, 200);
        reject(
          new CockpitHostError('ai_failed', `${name} exited with ${code}${why ? `: ${why}` : ''}`),
        );
        return;
      }
      try {
        resolve({ text: parse({ stdout: out, stderr: err, code }) });
      } catch (e) {
        reject(e as Error);
      }
    });
    child.stdin.end(req.prompt);
  });
}
