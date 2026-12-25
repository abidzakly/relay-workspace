/**
 * The optional fast wake word, run in the browser: openWakeWord's pipeline (mel spectrogram → speech embedding →
 * the "hey jarvis" head) on the microphone frames, as ONNX models through onnxruntime-web (WASM, no native code, so
 * Mac and Windows need nothing). The pipeline follows openWakeWord's streaming code: 80 ms chunks, 8 mel frames per
 * chunk, an embedding over the last 76 mel frames, a decision over the last 16 embeddings.
 *
 * The pipeline is kept separate from the runtime (`NeuralRunner`) so it can be tested without the models.
 */

export const CHUNK = 1280; // 80 ms at 16 kHz
const MEL_BINS = 32;
const MEL_WINDOW = 76;
const EMB_DIM = 96;
const EMB_WINDOW = 16;
/** Samples of earlier audio the mel model needs in front of each chunk (3 hops of 160). */
const MEL_CONTEXT = 480;

export interface NeuralRunner {
  /** Raw audio (16-bit scale floats) to mel frames, flattened `[frames x 32]`. */
  mel(samples: Float32Array): Promise<Float32Array>;
  /** The last 76 mel frames (`[76 x 32]`) to one 96-number embedding. */
  embed(mel: Float32Array): Promise<Float32Array>;
  /** The last 16 embeddings (`[16 x 96]`) to the wake score, 0 to 1. */
  classify(embeddings: Float32Array): Promise<number>;
}

/** Streams audio in and scores each 80 ms step. */
export class NeuralWake {
  private raw = new Float32Array(0);
  private mel: Float32Array[] = Array.from({ length: MEL_WINDOW }, () =>
    new Float32Array(MEL_BINS).fill(1),
  );
  private emb: Float32Array[] = Array.from({ length: EMB_WINDOW }, () => new Float32Array(EMB_DIM));
  private pending = new Float32Array(0);

  constructor(private readonly runner: NeuralRunner) {}

  /**
   * Feed microphone samples in [-1, 1]. Returns the scores of the steps completed by this call (usually none or one).
   * Calls must not overlap: await each before the next (the listener drops frames while it is busy).
   */
  async push(samples: Float32Array): Promise<number[]> {
    const all = new Float32Array(this.pending.length + samples.length);
    all.set(this.pending);
    all.set(samples, this.pending.length);
    const scores: number[] = [];
    let at = 0;
    while (all.length - at >= CHUNK) {
      const chunk = all.subarray(at, at + CHUNK);
      at += CHUNK;
      scores.push(await this.step(chunk));
    }
    this.pending = all.slice(at);
    return scores;
  }

  private async step(chunk: Float32Array): Promise<number> {
    // The models expect 16-bit-scale values.
    const scaled = new Float32Array(chunk.length);
    for (let i = 0; i < chunk.length; i++) scaled[i] = chunk[i]! * 32768;
    const keep = new Float32Array(this.raw.length + scaled.length);
    keep.set(this.raw);
    keep.set(scaled, this.raw.length);
    this.raw = keep.slice(Math.max(0, keep.length - (CHUNK + MEL_CONTEXT)));

    const flat = await this.runner.mel(this.raw);
    const frames = Math.floor(flat.length / MEL_BINS);
    for (let f = 0; f < frames; f++) {
      const row = flat.slice(f * MEL_BINS, (f + 1) * MEL_BINS);
      for (let k = 0; k < MEL_BINS; k++) row[k] = row[k]! / 10 + 2; // openWakeWord's scaling
      this.mel.push(row);
    }
    this.mel = this.mel.slice(-MEL_WINDOW);

    const melIn = new Float32Array(MEL_WINDOW * MEL_BINS);
    this.mel.forEach((r, i) => melIn.set(r, i * MEL_BINS));
    this.emb.push(await this.runner.embed(melIn));
    this.emb = this.emb.slice(-EMB_WINDOW);

    const embIn = new Float32Array(EMB_WINDOW * EMB_DIM);
    this.emb.forEach((r, i) => embIn.set(r, i * EMB_DIM));
    return this.runner.classify(embIn);
  }
}

/** The score above which the step counts as the name (openWakeWord's default). */
export const NEURAL_THRESHOLD = 0.5;
/** Steps in a row above the threshold (2 = 160 ms), so one noisy step does not wake Jarvis. */
export const NEURAL_STEPS = 2;

/** Counts consecutive hits; true once `NEURAL_STEPS` in a row cleared the threshold. */
export class Trigger {
  private run = 0;
  update(score: number): boolean {
    this.run = score >= NEURAL_THRESHOLD ? this.run + 1 : 0;
    if (this.run >= NEURAL_STEPS) {
      this.run = 0;
      return true;
    }
    return false;
  }
}

/** Is this phrase one the shipped model can hear? ("Jarvis", "Hey Jarvis", any case or punctuation.) */
export function neuralCanHear(phrase: string): boolean {
  const p = phrase
    .toLowerCase()
    .replace(/[^a-z ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return p === 'jarvis' || p === 'hey jarvis';
}

/** The three models from this Relay's own server, run by onnxruntime-web (loaded only when the feature is on). */
export async function createOrtRunner(base = '/api/voice/neural'): Promise<NeuralRunner> {
  const ort = await import('onnxruntime-web/wasm');
  const wasm = (await import('onnxruntime-web/ort-wasm-simd-threaded.wasm?url')).default;
  // The WASM file comes from this app, never a CDN; one thread needs no cross-origin isolation.
  ort.env.wasm.wasmPaths = { wasm };
  ort.env.wasm.numThreads = 1;
  const load = async (file: string) => {
    const res = await fetch(`${base}/${file}`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(`neural model ${file}: HTTP ${res.status}`);
    return ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), {
      executionProviders: ['wasm'],
    });
  };
  const [mel, emb, head] = await Promise.all([
    load('melspectrogram.onnx'),
    load('embedding_model.onnx'),
    load('hey_jarvis_v0.1.onnx'),
  ]);
  const first = async (s: typeof mel, t: InstanceType<typeof ort.Tensor>) => {
    const out = await s.run({ [s.inputNames[0]!]: t });
    return out[s.outputNames[0]!]!.data as Float32Array;
  };
  return {
    mel: (x) => first(mel, new ort.Tensor('float32', x, [1, x.length])),
    embed: (x) => first(emb, new ort.Tensor('float32', x, [1, MEL_WINDOW, MEL_BINS, 1])),
    classify: async (x) =>
      (await first(head, new ort.Tensor('float32', x, [1, EMB_WINDOW, EMB_DIM])))[0]!,
  };
}
