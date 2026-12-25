/**
 * The voice lock's speaker model, run in the browser: WeSpeaker's ResNet34 r-vector (trained on 5994 VoxCeleb2
 * speakers, CC BY 4.0) through onnxruntime-web. Audio → Kaldi-style 80-bin log filterbank with mean normalisation →
 * one 256-number embedding; two clips of the same voice point the same way (cosine), different voices do not.
 *
 * The features follow `torchaudio.compliance.kaldi.fbank` as WeSpeaker calls it (25 ms Hamming frames every 10 ms,
 * DC removed, pre-emphasis 0.97, 512-point power spectrum, 80 mel bins from 20 Hz to 8 kHz, natural log), kept pure so
 * they can be tested without the model.
 */

const SR = 16_000;
const FRAME = 400;
const HOP = 160;
const NFFT = 512;
export const FBANK_BINS = 80;
export const SPEAKER_DIM = 256;
/** Below this much speech the embedding is noise (WeSpeaker wants at least ~0.5 s). */
const MIN_FRAMES = 50;

const hamming = Float64Array.from(
  { length: FRAME },
  (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (FRAME - 1)),
);

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b]! * cr - im[b]! * ci;
        const ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

const mel = (f: number) => 1127 * Math.log(1 + f / 700);

/** Kaldi's mel banks: triangles in mel space over the FFT bins below Nyquist. */
const BANKS: Float64Array[] = (() => {
  const lo = mel(20);
  const hi = mel(SR / 2);
  const delta = (hi - lo) / (FBANK_BINS + 1);
  const width = SR / NFFT;
  return Array.from({ length: FBANK_BINS }, (_, b) => {
    const left = lo + b * delta;
    const center = left + delta;
    const right = center + delta;
    const w = new Float64Array(NFFT / 2);
    for (let i = 0; i < NFFT / 2; i++) {
      const m = mel(width * i);
      const up = (m - left) / (center - left);
      const down = (right - m) / (right - center);
      w[i] = Math.max(0, Math.min(up, down));
    }
    return w;
  });
})();

/** Log filterbank frames `[frames x 80]`, flattened, mean-normalised over the clip. Samples in [-1, 1]. */
export function fbank(pcm: Float32Array): { data: Float32Array; frames: number } {
  const frames = pcm.length < FRAME ? 0 : 1 + Math.floor((pcm.length - FRAME) / HOP);
  const data = new Float32Array(frames * FBANK_BINS);
  const re = new Float64Array(NFFT);
  const im = new Float64Array(NFFT);
  const x = new Float64Array(FRAME);
  for (let f = 0; f < frames; f++) {
    const s = f * HOP;
    let mean = 0;
    for (let i = 0; i < FRAME; i++) {
      x[i] = pcm[s + i]! * 32768; // WeSpeaker feeds 16-bit-scale samples
      mean += x[i]!;
    }
    mean /= FRAME;
    for (let i = 0; i < FRAME; i++) x[i] = x[i]! - mean;
    for (let i = FRAME - 1; i > 0; i--) x[i] = x[i]! - 0.97 * x[i - 1]!;
    x[0] = x[0]! - 0.97 * x[0]!;
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < FRAME; i++) re[i] = x[i]! * hamming[i]!;
    fft(re, im);
    for (let b = 0; b < FBANK_BINS; b++) {
      const w = BANKS[b]!;
      let e = 0;
      for (let i = 0; i < NFFT / 2; i++) e += w[i]! * (re[i]! * re[i]! + im[i]! * im[i]!);
      data[f * FBANK_BINS + b] = Math.log(Math.max(e, 1.1920929e-7));
    }
  }
  for (let b = 0; b < FBANK_BINS; b++) {
    let m = 0;
    for (let f = 0; f < frames; f++) m += data[f * FBANK_BINS + b]!;
    m /= Math.max(1, frames);
    for (let f = 0; f < frames; f++) data[f * FBANK_BINS + b] = data[f * FBANK_BINS + b]! - m;
  }
  return { data, frames };
}

/** Cuts the quiet before and after the speech (10 ms steps under 8% of the loudest), so silence does not dilute it. */
export function trimQuiet(pcm: Float32Array, ratio = 0.08): Float32Array {
  const n = Math.floor(pcm.length / HOP);
  const e = new Float64Array(n);
  let peak = 1e-9;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = i * HOP; j < (i + 1) * HOP; j++) s += pcm[j]! * pcm[j]!;
    e[i] = Math.sqrt(s / HOP);
    peak = Math.max(peak, e[i]!);
  }
  let a = 0;
  while (a < n && e[a]! <= peak * ratio) a++;
  let b = n - 1;
  while (b > a && e[b]! <= peak * ratio) b--;
  if (a >= n) return pcm.subarray(0, 0);
  return pcm.subarray(Math.max(0, a - 5) * HOP, Math.min(n, b + 6) * HOP);
}

export const cosine = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let d = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    d += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return d / (Math.sqrt(na * nb) || 1);
};

/** Runs the model on a filterbank; injectable so the pipeline can be tested without it. */
export type SpeakerRunner = (feats: Float32Array, frames: number) => Promise<Float32Array>;

/** One clip to its unit-length embedding, or null when it holds too little speech. */
export async function embedWith(run: SpeakerRunner, pcm: Float32Array): Promise<number[] | null> {
  const { data, frames } = fbank(trimQuiet(pcm));
  if (frames < MIN_FRAMES) return null;
  const e = await run(data, frames);
  let n = 0;
  for (const v of e) n += v * v;
  n = Math.sqrt(n) || 1;
  return Array.from(e, (v) => Math.round((v / n) * 1e5) / 1e5);
}

/** The model from this Relay's own server (downloaded once in the setup), run by onnxruntime-web. */
export async function createSpeakerRunner(
  url = '/api/voice/speaker-model',
): Promise<SpeakerRunner> {
  const ort = await import('onnxruntime-web/wasm');
  const wasm = (await import('onnxruntime-web/ort-wasm-simd-threaded.wasm?url')).default;
  ort.env.wasm.wasmPaths = { wasm };
  ort.env.wasm.numThreads = 1;
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`speaker model: HTTP ${res.status}`);
  const s = await ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), {
    executionProviders: ['wasm'],
  });
  return async (feats, frames) => {
    const out = await s.run({
      [s.inputNames[0]!]: new ort.Tensor('float32', feats, [1, frames, FBANK_BINS]),
    });
    return out[s.outputNames[0]!]!.data as Float32Array;
  };
}

let shared: Promise<SpeakerRunner> | null = null;
let failedAt = 0;

/**
 * This tab's voice embedding of a clip, or null when the model is not downloaded (or failed to load). A failure is
 * retried after a minute, so a model downloaded meanwhile is picked up without a reload.
 */
export async function speakerEmbedding(pcm: Float32Array): Promise<number[] | null> {
  if (!shared) {
    if (Date.now() - failedAt < 60_000) return null;
    shared = createSpeakerRunner();
  }
  try {
    return await embedWith(await shared, pcm);
  } catch {
    shared = null;
    failedAt = Date.now();
    return null;
  }
}
