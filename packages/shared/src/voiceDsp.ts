/** Small, dependency-free speech features (16 kHz mono PCM floats): MFCCs, energy gate, and DTW. Used by the server (wake gate, enrolment) and the browser (the stop and resume words). */

export const SAMPLE_RATE = 16_000;
const FRAME = 400; // 25 ms
const HOP = 160; // 10 ms
const NFFT = 512;
const NMEL = 26;
const NCEP = 13;

const hamming = Float32Array.from(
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

const hz2mel = (f: number) => 2595 * Math.log10(1 + f / 700);
const mel2hz = (m: number) => 700 * (10 ** (m / 2595) - 1);

const FILTERS: Float64Array[] = (() => {
  const lo = hz2mel(80);
  const hi = hz2mel(SAMPLE_RATE / 2);
  const pts = Array.from({ length: NMEL + 2 }, (_, i) =>
    Math.floor(((NFFT + 1) * mel2hz(lo + ((hi - lo) * i) / (NMEL + 1))) / SAMPLE_RATE),
  );
  return Array.from({ length: NMEL }, (_, m) => {
    const f = new Float64Array(NFFT / 2 + 1);
    for (let k = pts[m]!; k < pts[m + 1]!; k++)
      f[k] = (k - pts[m]!) / Math.max(1, pts[m + 1]! - pts[m]!);
    for (let k = pts[m + 1]!; k < pts[m + 2]!; k++)
      f[k] = (pts[m + 2]! - k) / Math.max(1, pts[m + 2]! - pts[m + 1]!);
    return f;
  });
})();

/** MFCC frames (NCEP coefficients each), with per-utterance mean/variance normalisation. */
export function mfcc(pcm: Float32Array): Float32Array[] {
  const out: Float32Array[] = [];
  const re = new Float64Array(NFFT);
  const im = new Float64Array(NFFT);
  for (let s = 0; s + FRAME <= pcm.length; s += HOP) {
    re.fill(0);
    im.fill(0);
    let prev = 0;
    for (let i = 0; i < FRAME; i++) {
      const x = pcm[s + i]!;
      re[i] = (x - 0.97 * prev) * hamming[i]!;
      prev = x;
    }
    fft(re, im);
    const mel = FILTERS.map((f) => {
      let e = 0;
      for (let k = 0; k <= NFFT / 2; k++) e += f[k]! * (re[k]! * re[k]! + im[k]! * im[k]!);
      return Math.log(e + 1e-10);
    });
    const c = new Float32Array(NCEP);
    for (let i = 0; i < NCEP; i++) {
      let v = 0;
      for (let m = 0; m < NMEL; m++) v += mel[m]! * Math.cos((Math.PI * i * (m + 0.5)) / NMEL);
      c[i] = v;
    }
    out.push(c);
  }
  // Drop c0 (loudness) and normalise each coefficient over the utterance.
  const frames = out.map((c) => c.slice(1));
  const d = NCEP - 1;
  for (let j = 0; j < d; j++) {
    let mean = 0;
    for (const f of frames) mean += f[j]!;
    mean /= Math.max(1, frames.length);
    let v = 0;
    for (const f of frames) v += (f[j]! - mean) ** 2;
    const sd = Math.sqrt(v / Math.max(1, frames.length)) || 1;
    for (const f of frames) f[j] = (f[j]! - mean) / sd;
  }
  return frames;
}

export function rms(pcm: Float32Array): number {
  let e = 0;
  for (const x of pcm) e += x * x;
  return Math.sqrt(e / Math.max(1, pcm.length));
}

/** Trim leading/trailing silence (frames below `ratio` of the peak frame energy). */
export function trimSilence(pcm: Float32Array, ratio = 0.08): Float32Array {
  const n = Math.floor(pcm.length / HOP);
  const e: number[] = [];
  for (let i = 0; i < n; i++) e.push(rms(pcm.subarray(i * HOP, (i + 1) * HOP)));
  const peak = Math.max(...e, 1e-9);
  const th = peak * ratio;
  let a = e.findIndex((x) => x > th);
  let b = e.length - 1 - [...e].reverse().findIndex((x) => x > th);
  if (a < 0) return pcm.subarray(0, 0);
  a = Math.max(0, a - 3);
  b = Math.min(e.length - 1, b + 3);
  return pcm.subarray(a * HOP, (b + 1) * HOP);
}

const dist = (a: Float32Array, b: Float32Array): number => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i]! - b[i]!) ** 2;
  return Math.sqrt(s);
};

/** Length-normalised dynamic time warping distance between two MFCC sequences (band-limited). */
export function dtw(a: Float32Array[], b: Float32Array[]): number {
  if (a.length === 0 || b.length === 0) return Infinity;
  const band = Math.max(
    Math.abs(a.length - b.length),
    Math.ceil(Math.max(a.length, b.length) * 0.3),
  );
  let prev = new Float64Array(b.length + 1).fill(Infinity);
  prev[0] = 0;
  for (let i = 1; i <= a.length; i++) {
    const cur = new Float64Array(b.length + 1).fill(Infinity);
    const lo = Math.max(1, i - band);
    const hi = Math.min(b.length, i + band);
    for (let j = lo; j <= hi; j++) {
      cur[j] = dist(a[i - 1]!, b[j - 1]!) + Math.min(prev[j]!, cur[j - 1]!, prev[j - 1]!);
    }
    prev = cur;
  }
  return prev[b.length]! / (a.length + b.length);
}

/** A fixed-size voice embedding: mean and std of each MFCC coefficient over speech frames (unit length). */
export function embedding(pcm: Float32Array): Float32Array {
  const raw = mfccRaw(pcm);
  const d = NCEP - 1;
  const out = new Float32Array(d * 2);
  for (let j = 0; j < d; j++) {
    let m = 0;
    for (const f of raw) m += f[j]!;
    m /= Math.max(1, raw.length);
    let v = 0;
    for (const f of raw) v += (f[j]! - m) ** 2;
    out[j] = m;
    out[d + j] = Math.sqrt(v / Math.max(1, raw.length));
  }
  return out;
}

/** MFCCs without per-utterance normalisation (a speaker's timbre lives in the absolute values). */
function mfccRaw(pcm: Float32Array): Float32Array[] {
  const out: Float32Array[] = [];
  const re = new Float64Array(NFFT);
  const im = new Float64Array(NFFT);
  for (let s = 0; s + FRAME <= pcm.length; s += HOP) {
    re.fill(0);
    im.fill(0);
    let prev = 0;
    for (let i = 0; i < FRAME; i++) {
      const x = pcm[s + i]!;
      re[i] = (x - 0.97 * prev) * hamming[i]!;
      prev = x;
    }
    fft(re, im);
    const mel = FILTERS.map((f) => {
      let e = 0;
      for (let k = 0; k <= NFFT / 2; k++) e += f[k]! * (re[k]! * re[k]! + im[k]! * im[k]!);
      return Math.log(e + 1e-10);
    });
    const c = new Float32Array(NCEP - 1);
    for (let i = 1; i < NCEP; i++) {
      let v = 0;
      for (let m = 0; m < NMEL; m++) v += mel[m]! * Math.cos((Math.PI * i * (m + 0.5)) / NMEL);
      c[i - 1] = v;
    }
    out.push(c);
  }
  return out;
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let d = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    d += a[i]! * b[i]!;
    na += a[i]! ** 2;
    nb += b[i]! ** 2;
  }
  return d / (Math.sqrt(na * nb) || 1);
}
