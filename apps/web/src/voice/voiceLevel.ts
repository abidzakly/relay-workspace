/**
 * How loud the conversation is right now (0..1), for the glow aura: the microphone while you talk, Jarvis's reply
 * while it speaks. Plain module state, read in an animation frame, so nothing re-renders at audio rate.
 */

/** Speech RMS is small (0.01–0.1): scale it into 0..1. */
export const normalise = (rms: number, gain: number): number =>
  Math.min(1, Math.max(0, rms * gain));

/** Rises fast, falls slowly, so the glow swells with a word and fades between words instead of flickering. */
export const smooth = (prev: number, target: number): number =>
  target > prev ? prev * 0.4 + target * 0.6 : prev * 0.85 + target * 0.15;

let mic = 0;
let analyser: AnalyserNode | null = null;
let buf: Float32Array<ArrayBuffer> | null = null;
let out = 0;

/** One microphone frame's RMS (called for every frame the listener gets). */
export function setMicLevel(rms: number): void {
  mic = smooth(mic, normalise(rms, 12));
}

export const micLevel = (): number => mic;

/** The analyser on the reply audio while it plays; null when it ends or could not be attached. */
export function setPlaybackAnalyser(a: AnalyserNode | null): void {
  analyser = a;
  buf = a ? new Float32Array(a.fftSize) : null;
}

let ctx: AudioContext | null = null;

/** Wakes the shared playback context early (before the reply is ready), so it is running by the time audio plays. */
export function warmMeter(): void {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  } catch {
    ctx = null;
  }
}

/**
 * Measures `audio` while it plays. Only when the context already runs: a suspended context would route the reply
 * into silence without `play()` failing, and the user would hear nothing. Returns the detach function.
 */
export function attachMeter(audio: HTMLAudioElement): () => void {
  if (ctx?.state !== 'running') return () => undefined;
  try {
    const src = ctx.createMediaElementSource(audio);
    const a = ctx.createAnalyser();
    a.fftSize = 256;
    src.connect(a);
    a.connect(ctx.destination);
    setPlaybackAnalyser(a);
    return () => {
      if (analyser === a) setPlaybackAnalyser(null);
      src.disconnect();
      a.disconnect();
    };
  } catch {
    return () => undefined;
  }
}

/** The reply's loudness, or null when it is not measurable (no analyser): the aura then pulses on its own. */
export function playbackLevel(): number | null {
  if (!analyser || !buf) return null;
  analyser.getFloatTimeDomainData(buf);
  let e = 0;
  for (const x of buf) e += x * x;
  out = smooth(out, normalise(Math.sqrt(e / buf.length), 5));
  return out;
}
