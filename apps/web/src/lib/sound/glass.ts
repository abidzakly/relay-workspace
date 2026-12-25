import { useUiStore } from '@/store/ui';
import { audioContext } from './engine';

/**
 * Glass sounds for the crystals, synthesised with Web Audio (no recorded assets):
 *  - `shatter`: a hard impact, the crack's hiss, a low thump, then a spray of small shards tinkling away across the
 *    stereo field, all in a short glassy room.
 *  - `mend`: the same played backwards in spirit: a rising hiss and shards that converge, faster and higher, onto one
 *    clear chime as the crystal closes.
 * Same rules as every other sound: off unless sound is on, never before a gesture, never in a hidden tab.
 */
export type GlassSound = 'shatter' | 'mend';

/** Many crystals can break at once (a celebration): play one, a little louder, rather than a wall of noise. */
const MIN_GAP_S = 0.12;
const last: Record<GlassSound, number> = { shatter: -1, mend: -1 };

let room: { input: GainNode; ctx: AudioContext } | null = null;

/** A small bright room: a convolver fed with decaying stereo noise. Built once per context. */
function reverb(c: AudioContext): AudioNode {
  if (room?.ctx === c) return room.input;
  const length = Math.floor(c.sampleRate * 1.6);
  const impulse = c.createBuffer(2, length, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 3.2);
  }
  const conv = c.createConvolver();
  conv.buffer = impulse;
  const input = c.createGain();
  input.gain.value = 0.32;
  const tone = c.createBiquadFilter();
  tone.type = 'highpass';
  tone.frequency.value = 900;
  input.connect(tone).connect(conv).connect(c.destination);
  room = { input, ctx: c };
  return input;
}

/** Output for one voice: straight out and into the room, panned. */
function out(c: AudioContext, pan = 0, wet = 1): AudioNode {
  const p = c.createStereoPanner();
  p.pan.value = pan;
  p.connect(c.destination);
  if (wet > 0) {
    const send = c.createGain();
    send.gain.value = wet;
    p.connect(send).connect(reverb(c));
  }
  return p;
}

function noiseBuffer(c: AudioContext, seconds: number, shape: (x: number) => number): AudioBuffer {
  const length = Math.max(1, Math.floor(c.sampleRate * seconds));
  const buffer = c.createBuffer(1, length, c.sampleRate);
  const d = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) d[i] = (Math.random() * 2 - 1) * shape(i / length);
  return buffer;
}

/** Filtered noise with an envelope baked into the buffer. */
function hiss(
  c: AudioContext,
  at: number,
  seconds: number,
  shape: (x: number) => number,
  filter: { type: BiquadFilterType; freq: number; q?: number },
  gain: number,
  dest: AudioNode,
): void {
  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c, seconds, shape);
  const f = c.createBiquadFilter();
  f.type = filter.type;
  f.frequency.value = filter.freq;
  f.Q.value = filter.q ?? 0.7;
  const g = c.createGain();
  g.gain.value = gain;
  src.connect(f).connect(g).connect(dest);
  src.start(at);
}

/** One glass shard: a struck bar, two inharmonic sine partials with a click of an attack. */
function tink(
  c: AudioContext,
  freq: number,
  at: number,
  gain: number,
  decay: number,
  dest: AudioNode,
): void {
  for (const [ratio, level, k] of [
    [1, 1, 1],
    [2.76, 0.45, 0.55],
    [5.4, 0.18, 0.3],
  ] as const) {
    const osc = c.createOscillator();
    const amp = c.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq * ratio;
    amp.gain.setValueAtTime(0.0001, at);
    amp.gain.exponentialRampToValueAtTime(gain * level, at + 0.003);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + decay * k);
    osc.connect(amp).connect(dest);
    osc.start(at);
    osc.stop(at + decay * k + 0.02);
  }
}

function thump(c: AudioContext, at: number, gain: number): void {
  const osc = c.createOscillator();
  const amp = c.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(120, at);
  osc.frequency.exponentialRampToValueAtTime(48, at + 0.16);
  amp.gain.setValueAtTime(gain, at);
  amp.gain.exponentialRampToValueAtTime(0.0001, at + 0.2);
  osc.connect(amp).connect(c.destination);
  osc.start(at);
  osc.stop(at + 0.22);
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

function shatter(c: AudioContext, t: number, loud: number): void {
  const centre = out(c, 0, 0.8);
  // impact: a hard bright crack
  hiss(
    c,
    t,
    0.14,
    (x) => Math.pow(1 - x, 6),
    { type: 'highpass', freq: 2600 },
    0.55 * loud,
    centre,
  );
  // the crack running through: a longer band of hiss
  hiss(
    c,
    t + 0.005,
    0.55,
    (x) => Math.pow(1 - x, 3),
    { type: 'bandpass', freq: 5200, q: 0.6 },
    0.3 * loud,
    centre,
  );
  thump(c, t, 0.22 * loud);
  // shards: a quick dense spray that thins out and falls quieter, scattered left and right
  const n = 18;
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    const at = t + 0.01 + Math.pow(x, 1.7) * 0.95 + rand(-0.01, 0.02);
    const g = (0.13 - x * 0.1) * loud * rand(0.6, 1);
    tink(c, rand(2300, 6800), at, g, rand(0.08, 0.28), out(c, rand(-0.8, 0.8), 0.9));
  }
}

function mend(c: AudioContext, t: number, loud: number): void {
  const centre = out(c, 0, 1);
  // a hiss drawn in, rising to the moment the pieces meet
  hiss(c, t, 0.78, (x) => Math.pow(x, 3.5), { type: 'highpass', freq: 3200 }, 0.2 * loud, centre);
  // shards converging: sparse at first, faster and higher as they arrive, from the sides towards the middle
  const n = 12;
  const meet = 0.8;
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    const at = t + meet * (1 - Math.pow(1 - x, 2)) - 0.04;
    const side = (i % 2 ? 1 : -1) * (1 - x) * 0.8;
    tink(
      c,
      2200 + x * 3600 + rand(-150, 150),
      at,
      (0.04 + x * 0.06) * loud,
      rand(0.06, 0.14),
      out(c, side, 0.9),
    );
  }
  // whole again: one clear chime
  const ring = out(c, 0, 1.4);
  tink(c, 1567.98, t + meet, 0.2 * loud, 1.1, ring);
  tink(c, 2349.32, t + meet + 0.012, 0.09 * loud, 0.9, ring);
}

/** Best effort: a browser that refuses audio stays silent. */
export function playGlass(kind: GlassSound): void {
  if (!useUiStore.getState().soundOn || document.hidden) return;
  const c = audioContext();
  if (!c) return;
  try {
    if (c.state === 'suspended') void c.resume();
    const now = c.currentTime;
    if (now - last[kind] < MIN_GAP_S) return;
    last[kind] = now;
    (kind === 'shatter' ? shatter : mend)(c, now + 0.01, 1);
  } catch {
    /* silence is fine */
  }
}
