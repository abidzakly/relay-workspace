import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { pcmToWav } from './wav';

const run = promisify(execFile);

/** whisper.cpp is not installed, or not where Relay can find it. */
export class WhisperMissingError extends Error {
  constructor(binary: string) {
    super(
      `Speech-to-text needs whisper.cpp, but "${binary}" was not found. ` +
        'Install it (macOS: brew install whisper-cpp), then try again.',
    );
    this.name = 'WhisperMissingError';
  }
}

/**
 * The whisper.cpp command: an explicit path wins, else `whisper-cli` on PATH or in the usual install folders.
 * Those folders matter when the server starts without a login shell (launchd, a GUI launcher) and PATH lacks Homebrew.
 */
export function findWhisper(
  explicit?: string,
  env: { path?: string; fallback?: string[] } = {},
): string | null {
  if (explicit && explicit !== 'whisper-cli') return explicit;
  const exe = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
  const fallback = env.fallback ?? [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    join(homedir(), '.local', 'bin'),
  ];
  const dirs = [...(env.path ?? process.env.PATH ?? '').split(delimiter), ...fallback].filter(
    Boolean,
  );
  for (const d of dirs) if (existsSync(join(d, exe))) return join(d, exe);
  return null;
}

export interface SttOptions {
  /** `whisper-cli` (whisper.cpp) executable. */
  binary: string;
  /** A ggml model file (`ggml-small.bin`, `ggml-large-v3-turbo.bin`…). */
  model: string;
  timeoutMs?: number;
  /** Words to expect (whisper's initial prompt): a single short word is otherwise easy to mishear. */
  prompt?: string;
}

/** What whisper.cpp prints for non-speech; dropped so they never reach the agent. */
const NOISE = /^\s*[[(][^\])]*[\])]\s*$/;

export function cleanTranscript(raw: string): string {
  return raw
    .split('\n')
    .map((l) => l.replace(/^\[[^\]]*-->[^\]]*\]\s*/, '').trim())
    .filter((l) => l && !NOISE.test(l))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Local speech-to-text with whisper.cpp, language auto-detected (Indonesian and English mixed).
 * The audio goes to a private temp folder for the length of the call and is deleted in `finally`, success or not.
 */
export async function transcribe(pcm: Float32Array, o: SttOptions): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'relay-stt-'));
  try {
    const wav = join(dir, 'in.wav');
    await writeFile(wav, pcmToWav(pcm), { mode: 0o600 });
    const { stdout } = await run(
      o.binary,
      [
        '-m',
        o.model,
        '-f',
        wav,
        '-l',
        'auto',
        '-nt',
        '-np',
        ...(o.prompt ? ['--prompt', o.prompt] : []),
      ],
      {
        timeout: o.timeoutMs ?? 60_000,
        maxBuffer: 4 * 1024 * 1024,
      },
    );
    return cleanTranscript(stdout);
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    if (err.code === 'ENOENT' && err.syscall?.startsWith('spawn'))
      throw new WhisperMissingError(o.binary);
    throw e;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
