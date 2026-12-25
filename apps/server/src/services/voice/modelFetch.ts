import { createWriteStream, existsSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ModelsHome, VoiceStore } from './voiceStore';

/** Speech models the wizard can download, each with its size shown to the user before they agree. */
export interface VoiceModel {
  id: 'whisper-small' | 'whisper-large-v3-turbo';
  label: string;
  file: string;
  url: string;
  bytes: number;
}

const HF = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main';
export const VOICE_MODELS: readonly VoiceModel[] = [
  {
    id: 'whisper-small',
    label: 'Whisper small (fast, any laptop)',
    file: 'ggml-small.bin',
    url: `${HF}/ggml-small.bin`,
    bytes: 487_601_967,
  },
  {
    id: 'whisper-large-v3-turbo',
    label: 'Whisper large-v3-turbo (most accurate, wants a GPU or Apple silicon)',
    file: 'ggml-large-v3-turbo-q5_0.bin',
    url: `${HF}/ggml-large-v3-turbo-q5_0.bin`,
    bytes: 574_041_195,
  },
];

export const modelById = (id: string): VoiceModel | undefined =>
  VOICE_MODELS.find((m) => m.id === id);

export const modelPath = (store: ModelsHome, m: VoiceModel): string =>
  join(store.modelsDir, m.file);
export const hasModel = (store: ModelsHome, m: VoiceModel): boolean =>
  existsSync(modelPath(store, m));

export interface DownloadOptions {
  /** Called as bytes arrive (`total` is 0 when unknown). */
  onProgress?: (received: number, total: number) => void;
  /** Aborting stops the transfer and keeps the `.part` file, so a later call resumes. */
  signal?: AbortSignal;
  /** The size the finished file must have; a different size fails the download. */
  expectedBytes?: number;
}

/**
 * Downloads a file to `<dest>.part` first, so a cut download never looks complete. A `.part` file left by an earlier
 * attempt is continued with an HTTP Range request (when the server ignores it, the download restarts). A failure or an
 * abort keeps the `.part`; a wrong final size deletes it.
 */
export async function downloadTo(
  url: string,
  dest: string,
  fetchFn: typeof fetch = fetch,
  o: DownloadOptions = {},
): Promise<void> {
  const part = `${dest}.part`;
  let have = existsSync(part) ? statSync(part).size : 0;
  if (o.expectedBytes && have > o.expectedBytes) {
    rmSync(part, { force: true });
    have = 0;
  }
  if (o.expectedBytes && have === o.expectedBytes) {
    renameSync(part, dest);
    o.onProgress?.(have, have);
    return;
  }
  const res = await fetchFn(url, {
    redirect: 'follow',
    ...(o.signal ? { signal: o.signal } : {}),
    ...(have > 0 ? { headers: { Range: `bytes=${have}-` } } : {}),
  });
  if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status}`);
  const resumed = have > 0 && res.status === 206;
  if (!resumed) have = 0;
  const len = Number(res.headers.get('content-length') ?? 0);
  const total = o.expectedBytes ?? (len ? have + len : 0);
  let received = have;
  const counter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      received += chunk.length;
      o.onProgress?.(received, total);
      cb(null, chunk);
    },
  });
  o.onProgress?.(received, total);
  await pipeline(
    Readable.fromWeb(res.body as never),
    counter,
    createWriteStream(part, { flags: resumed ? 'a' : 'w' }),
    ...(o.signal ? [{ signal: o.signal }] : []),
  );
  const size = statSync(part).size;
  if (o.expectedBytes && size !== o.expectedBytes) {
    rmSync(part, { force: true });
    throw new Error(`download is ${size} bytes, expected ${o.expectedBytes}`);
  }
  renameSync(part, dest);
}

/** Downloads one model into the voice folder. */
export async function fetchModel(
  store: VoiceStore,
  m: VoiceModel,
  fetchFn: typeof fetch = fetch,
  o: DownloadOptions = {},
): Promise<void> {
  store.ensure();
  await downloadTo(m.url, modelPath(store, m), fetchFn, { expectedBytes: m.bytes, ...o });
}
