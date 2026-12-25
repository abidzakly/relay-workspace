import { guessLanguage } from '@relay/shared';
import { speakVoiceStream } from '@/lib/voiceApi';
import { attachMeter, warmMeter } from './voiceLevel';

/**
 * Plays Jarvis's reply, and can be cut off (barge-in). The server streams the Edge neural voice (or piper's WAV); when
 * no sound has started within a few seconds, or the server has no voice, the browser's own voice speaks that piece.
 */

/** How long a piece may stay silent before the browser's own voice takes over. */
export const SILENT_FALLBACK_MS = 4000;

let running = false;
let cancelled = false;
/** Stops whatever is playing now (the server stream, or the browser voice). */
let stopCurrent: (() => void) | null = null;

export const isSpeaking = (): boolean => running;

/** Where the reply is: its pieces, the piece playing, and how far into it (for pausing at a sentence). */
let parts: string[] = [];
let partIndex = 0;
/** When the current server piece started sounding (performance.now()), or null before it does. */
let soundingSince: number | null = null;
/** The browser voice speaks a sentence at a time: which one of the current piece. */
let browserSentence: number | null = null;

/** About how many characters Edge's voices say per second (used to guess the sentence a pause cut). */
const CHARS_PER_SECOND = 14;
/** Guess a little early: repeating the end of a sentence beats skipping its start. */
const EARLY_SECONDS = 1;

const sentencesOf = (text: string) => text.split(/(?<=[.!?])\s+/).filter(Boolean);

/** Which sentence of `piece` is being said after `charsSaid` characters. */
export function sentenceAt(piece: string, charsSaid: number): number {
  const ss = sentencesOf(piece);
  let n = 0;
  for (let i = 0; i < ss.length; i++) {
    n += ss[i]!.length + 1;
    if (n > charsSaid) return i;
  }
  return Math.max(0, ss.length - 1);
}

/** What is left to say from the start of the sentence playing now (`pieces` from `index`, `sentence` within it). */
export function restFrom(pieces: string[], index: number, sentence: number): string {
  const cur = pieces[index];
  if (cur === undefined) return '';
  return [...sentencesOf(cur).slice(sentence), ...pieces.slice(index + 1)].join(' ').trim();
}

/** The sentence of the piece playing now. */
function currentSentence(): number {
  return (
    browserSentence ??
    (soundingSince === null
      ? 0
      : sentenceAt(
          parts[partIndex] ?? '',
          Math.max(0, (performance.now() - soundingSince) / 1000 - EARLY_SECONDS) *
            CHARS_PER_SECOND,
        ))
  );
}

/** What has been said of the reply so far, up to the end of the sentence playing now. Empty when nothing plays. */
export function spokenSoFar(): string {
  if (!running) return '';
  const cur = sentencesOf(parts[partIndex] ?? '').slice(0, currentSentence() + 1);
  return [...parts.slice(0, partIndex), ...cur].join(' ').trim();
}

/**
 * Pauses the reply ("stop" said while it talks): stops it now and returns what is left from the start of the
 * sentence it was in, to say when the user resumes. Empty when nothing was playing.
 */
export function pauseSpeaking(): string {
  if (!running) return '';
  const rest = restFrom(parts, partIndex, currentSentence());
  stopSpeaking();
  return rest;
}

/** Cuts the reply off now (the wake phrase, "stop" or the user talking over it). */
export function stopSpeaking(): void {
  cancelled = true;
  stopCurrent?.();
}

/**
 * Sentence-sized pieces. The first is the first sentence alone (at most `first` characters), so the voice starts
 * as soon as possible; the rest are up to `max` (the server speaks up to 1500 characters at a time).
 */
export function chunksOf(text: string, max = 450, first = 160): string[] {
  const out: string[] = [];
  let cur = '';
  const limit = () => (out.length === 0 ? Math.min(first, max) : max);
  for (const part of text.split(/(?<=[.!?])\s+/)) {
    if (cur && (out.length === 0 || cur.length + part.length + 1 > limit())) {
      out.push(cur);
      cur = '';
    }
    // A sentence longer than the limit is cut at a space.
    let rest = part;
    while (rest.length > limit()) {
      const lim = limit();
      const at = rest.lastIndexOf(' ', lim);
      const cut = at > 0 ? at : lim;
      if (cur) {
        out.push(cur);
        cur = '';
      }
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut).trim();
    }
    cur = cur ? `${cur} ${rest}` : rest;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

/** The browser refused to play sound (autoplay policy: the page has not been clicked yet). */
export class PlaybackBlockedError extends Error {
  constructor() {
    super('playback blocked');
    this.name = 'PlaybackBlockedError';
  }
}

/** No sound began in time: the browser voice takes over. */
class SilentError extends Error {
  constructor() {
    super(`the voice did not start within ${SILENT_FALLBACK_MS / 1000} s`);
  }
}

const blocked = (e: unknown) => e instanceof DOMException && e.name === 'NotAllowedError';

/** MSE can play Edge's MP3 while it still arrives; elsewhere (and for piper's WAV) the whole file is played. */
const canStream = () =>
  typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported('audio/mpeg');

/** Feeds the response body into a MediaSource as it arrives. */
async function pump(res: Response, ms: MediaSource, signal: AbortSignal): Promise<void> {
  await new Promise<void>((r) => ms.addEventListener('sourceopen', () => r(), { once: true }));
  const sb = ms.addSourceBuffer('audio/mpeg');
  const reader = res.body!.getReader();
  const appended = () =>
    new Promise<void>((r) => sb.addEventListener('updateend', () => r(), { once: true }));
  for (;;) {
    const { done, value } = await reader.read();
    if (signal.aborted) return;
    if (done) break;
    sb.appendBuffer(value as BufferSource);
    await appended();
  }
  end(ms);
}

const end = (ms: MediaSource) => {
  try {
    if (ms.readyState === 'open') ms.endOfStream();
  } catch {
    /* already closed (the audio was stopped) */
  }
};

/**
 * Plays one piece from the server. `res` is the request already sent (the next piece is asked for while one plays).
 * Rejects with `SilentError` when no sound starts within `SILENT_FALLBACK_MS`.
 */
function playServer(res: Promise<Response>, ac: AbortController): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const audio = new Audio();
    let url: string | null = null;
    let detach: () => void = () => undefined;
    let settled = false;
    const finish = (err?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(silent);
      detach();
      audio.pause();
      if (url) URL.revokeObjectURL(url);
      stopCurrent = null;
      if (err === undefined) resolve();
      else reject(err);
    };
    const silent = setTimeout(() => {
      ac.abort();
      finish(new SilentError());
    }, SILENT_FALLBACK_MS);
    stopCurrent = () => {
      ac.abort();
      finish();
    };
    audio.onplaying = () => {
      clearTimeout(silent);
      soundingSince ??= performance.now();
    };
    audio.onended = () => finish();
    audio.onerror = () => finish(new Error('the reply audio could not be played'));
    res
      .then(async (r) => {
        if (settled) return;
        const mime = r.headers.get('content-type') ?? 'audio/mpeg';
        if (mime.startsWith('audio/mpeg') && canStream()) {
          const ms = new MediaSource();
          url = URL.createObjectURL(ms);
          audio.src = url;
          void pump(r, ms, ac.signal).catch((e: unknown) => {
            // A failure mid-reply: what arrived plays; a failure before any sound falls back.
            end(ms);
            if (audio.currentTime === 0) finish(e);
          });
        } else {
          url = URL.createObjectURL(await r.blob());
          if (settled) return;
          audio.src = url;
        }
        detach = attachMeter(audio); // the glow follows the reply's loudness
        await audio.play();
      })
      .catch((e: unknown) => {
        if (ac.signal.aborted && settled) return;
        finish(blocked(e) ? new PlaybackBlockedError() : e);
      });
  });
}

let voices: SpeechSynthesisVoice[] = [];
const loadVoices = () => {
  if (typeof speechSynthesis === 'undefined') return;
  voices = speechSynthesis.getVoices();
};
if (typeof speechSynthesis !== 'undefined') {
  loadVoices();
  speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
}

/** The browser's best voice for the language (macOS: Damayanti for Indonesian). */
export function browserVoiceFor(
  lang: 'id' | 'en',
  list: Pick<SpeechSynthesisVoice, 'lang' | 'localService' | 'name'>[] = voices,
) {
  const fits = list.filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith(lang));
  return fits.find((v) => v.localService) ?? fits[0] ?? null;
}

/** Speaks one piece with the browser's own voice, a sentence at a time (Chrome stops long utterances). */
async function playBrowser(text: string, lang: 'id' | 'en'): Promise<void> {
  if (typeof speechSynthesis === 'undefined') throw new Error('this browser has no built-in voice');
  const voice = browserVoiceFor(lang);
  const ss = sentencesOf(text);
  for (let si = 0; si < ss.length; si++) {
    const sentence = ss[si]!;
    if (cancelled) return;
    browserSentence = si;
    await new Promise<void>((resolve, reject) => {
      const u = new SpeechSynthesisUtterance(sentence);
      u.lang = lang === 'id' ? 'id-ID' : 'en-US';
      if (voice) u.voice = voice as SpeechSynthesisVoice;
      u.rate = 1.05;
      stopCurrent = () => {
        speechSynthesis.cancel();
        resolve();
      };
      u.onend = () => resolve();
      u.onerror = (e) =>
        e.error === 'interrupted' || e.error === 'canceled'
          ? resolve()
          : e.error === 'not-allowed'
            ? reject(new PlaybackBlockedError())
            : reject(new Error(`the browser voice failed (${e.error})`));
      speechSynthesis.speak(u);
    }).finally(() => (stopCurrent = null));
  }
}

/** Short lines voiced ahead of time (the reply to the wake phrase), so they play at once: `lang|text` → audio. */
const preloaded = new Map<string, { blob: Blob; type: string }>();
/** What the cache was made for (UI language and voices); another key empties it. */
let preloadKey: string | null = null;
const cacheKey = (lang: 'id' | 'en', text: string) => `${lang}|${text}`;

/** Is this line's audio ready to play without asking the server? */
export const isPreloaded = (text: string, lang: 'id' | 'en'): boolean => {
  const parts = chunksOf(text);
  return parts.length > 0 && parts.every((part) => preloaded.has(cacheKey(lang, part)));
};

/**
 * Voices `lines` now and keeps the audio, one line at a time. `key` names what the audio depends on (language and
 * the chosen voices): a new key drops what was kept. A line that fails is simply not kept; `speak` asks for it then.
 */
export async function preloadLines(
  lines: { text: string; lang: 'id' | 'en' }[],
  key: string,
): Promise<void> {
  if (key !== preloadKey) {
    preloaded.clear();
    preloadKey = key;
  }
  // Kept by the pieces `speak` asks for ("Here. Go ahead." is said as two), so every piece plays at once.
  const pieces = lines.flatMap(({ text, lang }) => chunksOf(text).map((part) => ({ part, lang })));
  for (const { part: text, lang } of pieces) {
    const k = cacheKey(lang, text);
    if (preloaded.has(k)) continue;
    try {
      const r = await speakVoiceStream(text, lang, new AbortController().signal);
      const blob = await r.blob();
      if (preloadKey !== key) return; // the language or voice changed meanwhile
      if (blob.size > 0)
        preloaded.set(k, { blob, type: r.headers.get('content-type') ?? 'audio/mpeg' });
    } catch {
      /* not kept: said the normal way */
    }
  }
}

/**
 * Speaks `text` piece by piece (the next piece is asked for while one plays); resolves when it ends or is cut off.
 * A piece the server cannot voice in time is spoken by the browser. Rejects only when no voice works at all, or the
 * browser would not play sound; the error names the server's reason. `lang` overrides the guess from the text.
 */
export async function speak(text: string, langOf?: 'id' | 'en'): Promise<void> {
  parts = chunksOf(text);
  if (parts.length === 0) return;
  const lang = langOf ?? guessLanguage(text);
  running = true;
  cancelled = false;
  warmMeter();
  const ask = (part: string) => {
    const ac = new AbortController();
    const kept = preloaded.get(cacheKey(lang, part));
    if (kept) {
      const res = Promise.resolve(
        new Response(kept.blob, { headers: { 'content-type': kept.type } }),
      );
      return { ac, res };
    }
    const res = speakVoiceStream(part, lang, ac.signal);
    res.catch(() => undefined);
    return { ac, res };
  };
  let next: ReturnType<typeof ask> | null = ask(parts[0]!);
  try {
    for (let i = 0; i < parts.length && !cancelled; i++) {
      const cur: ReturnType<typeof ask> = next!;
      // Ask for the next piece now, so it is ready (or streaming) when this one ends.
      next = i + 1 < parts.length ? ask(parts[i + 1]!) : null;
      partIndex = i;
      soundingSince = null;
      browserSentence = null;
      try {
        await playServer(cur.res, cur.ac);
      } catch (e) {
        if (cancelled) break;
        if (e instanceof PlaybackBlockedError) throw e;
        try {
          soundingSince = null;
          await playBrowser(parts[i]!, lang);
        } catch (be) {
          if (be instanceof PlaybackBlockedError) throw be;
          throw e instanceof SilentError ? be : e; // the server's reason says the most
        }
      }
    }
  } finally {
    next?.ac.abort();
    running = false;
    stopCurrent = null;
    browserSentence = null;
    soundingSince = null;
  }
}
