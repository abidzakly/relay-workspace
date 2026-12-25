import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { PassThrough, type Readable } from 'node:stream';
import { guessLanguage } from './language';
import { pcm16ToFloat, pcmToWav } from './wav';

/** A spoken reply: encoded audio the browser can play, or raw 16-bit PCM for a native player. */
export interface SpokenAudio {
  mime: 'audio/mpeg' | 'audio/L16';
  sampleRate: number;
  data: Buffer;
  engine: 'edge' | 'piper';
}

export interface TtsOptions {
  voiceIndonesian: string;
  voiceEnglish: string;
  /** Piper fallback: executable and one model per language. Absent = no local fallback. */
  piper?:
    | { binary: string; modelIndonesian?: string | undefined; modelEnglish?: string | undefined }
    | undefined;
  timeoutMs?: number;
  /** The language of the whole reply: a short first sentence alone can be guessed wrong. */
  lang?: 'id' | 'en' | undefined;
  /** Tests inject the Edge call. */
  edge?: (text: string, voice: string, signal: AbortSignal) => Promise<Buffer>;
  /** Tests inject the streaming Edge call (resolves at the first audio bytes). */
  edgeStream?: (text: string, voice: string, signal: AbortSignal) => Promise<Readable>;
}

/** The `edge-tts` command on PATH or in the usual install folders (pipx, Homebrew); null when not installed. */
export function findEdgeTts(): string | null {
  const exe = process.platform === 'win32' ? 'edge-tts.exe' : 'edge-tts';
  const dirs = [
    ...(process.env.PATH ?? '').split(delimiter),
    join(homedir(), '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ].filter(Boolean);
  for (const d of dirs) if (existsSync(join(d, exe))) return join(d, exe);
  return null;
}

/**
 * Edge neural voice through the maintained `edge-tts` command (pip install edge-tts). Microsoft changes the
 * handshake of this unofficial service from time to time, so Relay leaves that moving target to the upstream
 * project instead of copying it. Only the reply text leaves the machine. Missing or broken: piper speaks locally.
 */
export function edgeSynthesize(
  text: string,
  voice: string,
  signal: AbortSignal,
  binary = 'edge-tts',
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      binary,
      ['--voice', voice, '--rate=+8%', '--text', text, '--write-media', '-'],
      { signal },
    );
    const out: Buffer[] = [];
    let err = '';
    child.stdout.on('data', (b: Buffer) => out.push(b));
    child.stderr.on('data', (b: Buffer) => (err = (err + b.toString()).slice(-4000)));
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 && out.length
        ? resolve(Buffer.concat(out))
        : reject(new Error(edgeFailure(code, err))),
    );
  });
}

/**
 * Edge as it speaks: resolves with the MP3 stream once the first audio bytes arrive, so the browser can start playing
 * long before the whole reply is made. Rejects when edge-tts ends without audio. A failure after the first bytes ends
 * the stream early (what was said plays).
 */
export function edgeStream(
  text: string,
  voice: string,
  signal: AbortSignal,
  binary = 'edge-tts',
): Promise<Readable> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      binary,
      ['--voice', voice, '--rate=+8%', '--text', text, '--write-media', '-'],
      { signal },
    );
    const out = new PassThrough();
    let err = '';
    let started = false;
    child.stderr.on('data', (b: Buffer) => (err = (err + b.toString()).slice(-4000)));
    child.stdout.once('data', () => {
      started = true;
      resolve(out);
    });
    child.stdout.pipe(out);
    out.on('close', () => child.kill()); // the browser went away: stop making audio nobody hears
    child.on('error', (e) => (started ? out.destroy(e) : reject(e)));
    child.on('close', (code) => {
      if (!started) reject(new Error(edgeFailure(code, err)));
    });
  });
}

/** edge-tts's own reason (its last `SomeError: text` line, minus the troubleshooting link), else its exit code. */
export function edgeFailure(code: number | null, stderr: string): string {
  const line = stderr
    .split('\n')
    .map((l) => l.trim())
    .reverse()
    .find((l) =>
      /^[\w.]+(Error|Exception|ConnectionClosedBeforeAudio|NoAudioReceived)\b.*:/.test(l),
    );
  if (!line) return `edge-tts exited ${code}`;
  const msg = line
    .replace(/^[\w.]*\./, '')
    .replace(/\s*See https?:\S+\s*$/, '')
    .trim();
  return `Edge TTS: ${msg}`;
}

function piperSynthesize(
  p: NonNullable<TtsOptions['piper']>,
  text: string,
  lang: 'id' | 'en',
  signal: AbortSignal,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const model = lang === 'id' ? p.modelIndonesian : p.modelEnglish;
    if (!model) return reject(new Error(`no local ${lang} voice is downloaded`));
    const child = spawn(p.binary, ['--model', model, '--output_raw'], { signal });
    const out: Buffer[] = [];
    child.stdout.on('data', (b: Buffer) => out.push(b));
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`piper exited ${code}`)),
    );
    child.stdin.end(text);
  });
}

/** How long Edge gets when a local voice can take over: short, so the fallback starts soon. */
export const EDGE_TIMEOUT_MS = 6000;
/** How long Edge gets when it is the only voice: a slow link to Microsoft (often 5–15 s) still speaks. */
export const EDGE_ALONE_TIMEOUT_MS = 20_000;

/**
 * Runs an Edge attempt, and once more when the first fails fast (Microsoft's service drops a connection now and then).
 * A timeout or the caller's abort is not retried: the time is already spent.
 */
async function edgeTwice<T>(
  attempt: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ value: T } | { error: unknown; timedOut: boolean }> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  signal?.addEventListener('abort', () => ac.abort(), { once: true });
  try {
    for (let i = 0; ; i++) {
      try {
        return { value: await attempt(ac.signal) };
      } catch (e) {
        if (ac.signal.aborted || i >= 1) return { error: e, timedOut: ac.signal.aborted };
      }
    }
  } finally {
    clearTimeout(timer);
  }
}

const timeoutError = (timeoutMs: number, hasLocal: boolean, cause: unknown) =>
  new Error(
    `Edge TTS did not answer within ${Math.round(timeoutMs / 1000)} s` +
      (hasLocal ? '' : ', and no local voice is downloaded for this language'),
    { cause },
  );

/** The voice and fallback for `text`. */
function plan(text: string, o: TtsOptions) {
  const lang = o.lang ?? guessLanguage(text);
  const voice = lang === 'id' ? o.voiceIndonesian : o.voiceEnglish;
  const hasLocal = Boolean(
    o.piper && (lang === 'id' ? o.piper.modelIndonesian : o.piper.modelEnglish),
  );
  const timeoutMs = o.timeoutMs ?? (hasLocal ? EDGE_TIMEOUT_MS : EDGE_ALONE_TIMEOUT_MS);
  return { lang, voice, hasLocal, timeoutMs };
}

/** Edge first (retried once); when it fails or times out (offline), piper speaks locally. */
export async function speak(
  text: string,
  o: TtsOptions,
  signal?: AbortSignal,
): Promise<SpokenAudio> {
  const { lang, voice, hasLocal, timeoutMs } = plan(text, o);
  const r = await edgeTwice((s) => (o.edge ?? edgeSynthesize)(text, voice, s), timeoutMs, signal);
  if ('value' in r) return { mime: 'audio/mpeg', sampleRate: 24000, data: r.value, engine: 'edge' };
  if (signal?.aborted) throw r.error;
  // A timeout surfaces as a bare AbortError: say what it means.
  const edgeError = r.timedOut ? timeoutError(timeoutMs, hasLocal, r.error) : r.error;
  // Edge failed and the local voice may be missing too: report Edge's error, not a second one.
  if (!o.piper || !hasLocal) throw edgeError;
  const pcm = await piperSynthesize(o.piper, text, lang, signal ?? new AbortController().signal);
  return { mime: 'audio/L16', sampleRate: 22050, data: pcm, engine: 'piper' };
}

/** A reply as it is made: Edge's MP3 stream, or piper's whole answer as a WAV. */
export interface SpokenStream {
  mime: 'audio/mpeg' | 'audio/wav';
  engine: 'edge' | 'piper';
  body: Readable | Buffer;
}

/** No sound from Edge yet after this long: a second request starts alongside (Microsoft's answer time is bursty). */
export const EDGE_HEDGE_MS = 2500;

/**
 * Edge's first bytes from whichever of up to two requests gives them first: the second starts when the first fails,
 * or after `hedgeMs` without sound. The loser is stopped. Times out after `timeoutMs` in all.
 */
export function firstStream(
  start: (signal: AbortSignal) => Promise<Readable>,
  o: { hedgeMs: number; timeoutMs: number; signal?: AbortSignal | undefined },
): Promise<{ value: Readable } | { error: unknown; timedOut: boolean }> {
  return new Promise((resolve) => {
    const runs: AbortController[] = [];
    let failed = 0;
    let lastError: unknown;
    let done = false;
    const finish = (
      r: { value: Readable } | { error: unknown; timedOut: boolean },
      keep?: AbortController,
    ) => {
      if (done) return;
      done = true;
      clearTimeout(hedge);
      clearTimeout(timer);
      for (const ac of runs) if (ac !== keep) ac.abort();
      resolve(r);
    };
    const launch = () => {
      if (done || runs.length >= 2) return;
      const ac = new AbortController();
      runs.push(ac);
      start(ac.signal).then(
        (value) => (done ? value.destroy() : finish({ value }, ac)),
        (e: unknown) => {
          lastError = e;
          failed++;
          if (failed >= 2 || (runs.length >= 2 && failed >= runs.length))
            finish({ error: e, timedOut: false });
          else if (runs.length < 2) launch(); // a fast failure: try again at once
        },
      );
    };
    const hedge = setTimeout(launch, o.hedgeMs);
    const timer = setTimeout(
      () => finish({ error: lastError ?? new Error('aborted'), timedOut: true }),
      o.timeoutMs,
    );
    o.signal?.addEventListener(
      'abort',
      () => finish({ error: o.signal?.reason ?? new Error('aborted'), timedOut: false }),
      { once: true },
    );
    launch();
  });
}

/** `speak`, but Edge's audio is handed over from its first bytes. The timeout only covers the wait for them. */
export async function speakStream(
  text: string,
  o: TtsOptions & { binary?: string; hedgeMs?: number },
  signal?: AbortSignal,
): Promise<SpokenStream> {
  const { lang, voice, hasLocal, timeoutMs } = plan(text, o);
  const run =
    o.edgeStream ?? ((t: string, v: string, s: AbortSignal) => edgeStream(t, v, s, o.binary));
  const r = await firstStream((s) => run(text, voice, s), {
    hedgeMs: o.hedgeMs ?? EDGE_HEDGE_MS,
    timeoutMs,
    signal,
  });
  if ('value' in r) return { mime: 'audio/mpeg', engine: 'edge', body: r.value };
  if (signal?.aborted) throw r.error;
  const edgeError = r.timedOut ? timeoutError(timeoutMs, hasLocal, r.error) : r.error;
  if (!o.piper || !hasLocal) throw edgeError;
  const pcm = await piperSynthesize(o.piper, text, lang, signal ?? new AbortController().signal);
  return { mime: 'audio/wav', engine: 'piper', body: pcmToWav(pcm16ToFloat(pcm), 22050) };
}

let lastWarm = 0;
/**
 * Opens the way to Microsoft before the reply is ready (while Jarvis thinks): DNS, TLS and edge-tts's own start-up.
 * At most once a minute; failures are ignored (the real call reports them).
 */
export function warmEdge(voice: string, binary = 'edge-tts', now = Date.now()): boolean {
  if (now - lastWarm < 60_000) return false;
  lastWarm = now;
  edgeSynthesize('ok', voice, AbortSignal.timeout(15_000), binary).catch(() => undefined);
  return true;
}
