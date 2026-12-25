import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { downloadTo, type DownloadOptions } from './modelFetch';
import type { VoiceStore } from './voiceStore';

/**
 * The optional fast wake word: openWakeWord's pipeline (mel spectrogram, speech embedding, the "hey jarvis" head),
 * three small ONNX files the browser runs. Downloaded only after the user saw the licence and agreed.
 *
 * Licences: the mel and embedding models are Apache-2.0; `hey_jarvis` is CC BY-NC-SA 4.0 (non-commercial).
 */
export interface NeuralFile {
  file: string;
  bytes: number;
}

const BASE = 'https://github.com/dscripka/openWakeWord/releases/download/v0.5.1';
export const NEURAL_ID = 'wake-neural';
export const NEURAL_LABEL = 'Fast wake word (Hey Jarvis)';
export const NEURAL_FILES: readonly NeuralFile[] = [
  { file: 'melspectrogram.onnx', bytes: 1_087_958 },
  { file: 'embedding_model.onnx', bytes: 1_326_578 },
  { file: 'hey_jarvis_v0.1.onnx', bytes: 1_271_370 },
];
export const NEURAL_BYTES = NEURAL_FILES.reduce((n, f) => n + f.bytes, 0);

export const neuralDir = (store: VoiceStore): string => join(store.modelsDir, 'neural');
export const neuralPath = (store: VoiceStore, file: string): string => join(neuralDir(store), file);
export const neuralFile = (name: string): NeuralFile | undefined =>
  NEURAL_FILES.find((f) => f.file === name);
export const hasNeural = (store: VoiceStore): boolean =>
  NEURAL_FILES.every((f) => existsSync(neuralPath(store, f.file)));

/** The three files in turn; progress counts all bytes together. */
export async function fetchNeural(
  store: VoiceStore,
  fetchFn: typeof fetch = fetch,
  o: DownloadOptions = {},
): Promise<void> {
  store.ensure();
  mkdirSync(neuralDir(store), { recursive: true });
  let done = 0;
  for (const f of NEURAL_FILES) {
    const dest = neuralPath(store, f.file);
    if (existsSync(dest)) {
      done += f.bytes;
      o.onProgress?.(done, NEURAL_BYTES);
      continue;
    }
    await downloadTo(`${BASE}/${f.file}`, dest, fetchFn, {
      ...(o.signal ? { signal: o.signal } : {}),
      expectedBytes: f.bytes,
      onProgress: (r) => o.onProgress?.(done + r, NEURAL_BYTES),
    });
    done += f.bytes;
  }
}
