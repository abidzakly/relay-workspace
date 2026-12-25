import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { downloadTo, type DownloadOptions } from './modelFetch';
import type { VoiceStore } from './voiceStore';

/**
 * The voice lock's speaker model: WeSpeaker's ResNet34 r-vector (VoxCeleb2, 5994 speakers), one ONNX file the
 * browser runs. Pinned to one Hugging Face commit and checked by size and SHA-256. Licence: CC BY 4.0 (commercial use allowed
 * with attribution: Wespeaker, https://github.com/wenet-e2e/wespeaker).
 */
export const SPEAKER_ID = 'speaker-id';
export const SPEAKER_LABEL = 'Voice lock model (WeSpeaker ResNet34)';
export const SPEAKER_FILE = 'voxceleb_resnet34_LM.onnx';
export const SPEAKER_BYTES = 26_530_309;
export const SPEAKER_SHA256 = '7bb2f06e9df17cdf1ef14ee8a15ab08ed28e8d0ef5054ee135741560df2ec068';
const URL =
  'https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34-LM/resolve/f0c48c298fd835726c27956a5d617bad7115627e/voxceleb_resnet34_LM.onnx';

export const speakerModelPath = (store: VoiceStore): string =>
  join(store.modelsDir, 'speaker', SPEAKER_FILE);
export const hasSpeakerModel = (store: VoiceStore): boolean => existsSync(speakerModelPath(store));

export async function fetchSpeakerModel(
  store: VoiceStore,
  fetchFn: typeof fetch = fetch,
  o: DownloadOptions = {},
): Promise<void> {
  store.ensure();
  mkdirSync(join(store.modelsDir, 'speaker'), { recursive: true });
  await downloadTo(URL, speakerModelPath(store), fetchFn, {
    ...o,
    expectedBytes: SPEAKER_BYTES,
  });
  // The browser runs this file: a right-sized but different file is removed, not used.
  const dest = speakerModelPath(store);
  if ((await sha256(dest)) !== SPEAKER_SHA256) {
    rmSync(dest, { force: true });
    throw new Error('the voice lock model does not match its checksum');
  }
}

const sha256 = (file: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(file)
      .on('data', (c) => h.update(c))
      .on('end', () => resolve(h.digest('hex')))
      .on('error', reject);
  });
