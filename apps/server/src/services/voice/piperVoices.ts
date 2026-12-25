import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { downloadTo, type DownloadOptions } from './modelFetch';
import type { ModelsHome, VoiceStore } from './voiceStore';

/**
 * Local fallback voices for piper: what speaks when the Edge neural voice cannot be reached (offline). Each is a model
 * plus its config file, downloaded once into the voice folder after the user saw the size and agreed.
 */
export interface PiperVoice {
  id: 'piper-id' | 'piper-en';
  lang: 'id' | 'en';
  label: string;
  /** Path under the voice repository, without extension. */
  path: string;
  bytes: number;
}

const HF = 'https://huggingface.co/rhasspy/piper-voices/resolve/main';
export const PIPER_VOICES: readonly PiperVoice[] = [
  {
    id: 'piper-id',
    lang: 'id',
    label: 'Indonesian (news_tts)',
    path: 'id/id_ID/news_tts/medium/id_ID-news_tts-medium',
    bytes: 63_227_000,
  },
  {
    id: 'piper-en',
    lang: 'en',
    label: 'English (lessac)',
    path: 'en/en_US/lessac/medium/en_US-lessac-medium',
    bytes: 63_206_000,
  },
];

export const piperVoiceById = (id: string): PiperVoice | undefined =>
  PIPER_VOICES.find((v) => v.id === id);

export const piperDir = (store: ModelsHome): string => join(store.modelsDir, 'piper');
const baseName = (v: PiperVoice): string => v.path.slice(v.path.lastIndexOf('/') + 1);

export const piperModelPath = (store: ModelsHome, v: PiperVoice): string =>
  join(piperDir(store), `${baseName(v)}.onnx`);

/** Present only when both the model and its config are there (piper reads `<model>.onnx.json` next to it). */
export const hasPiperVoice = (store: ModelsHome, v: PiperVoice): boolean =>
  existsSync(piperModelPath(store, v)) && existsSync(`${piperModelPath(store, v)}.json`);

export async function fetchPiperVoice(
  store: VoiceStore,
  v: PiperVoice,
  fetchFn: typeof fetch = fetch,
  o: DownloadOptions = {},
): Promise<void> {
  store.ensure();
  mkdirSync(piperDir(store), { recursive: true });
  const dest = piperModelPath(store, v);
  // The config first: the big model arriving last means "both present" is only ever true for a complete voice.
  await downloadTo(`${HF}/${v.path}.onnx.json`, `${dest}.json`, fetchFn);
  await downloadTo(`${HF}/${v.path}.onnx`, dest, fetchFn, o);
}

/** The piper command: the given path, else the first `piper` on PATH or in pipx's folder. Null when not installed. */
export function findPiper(explicit?: string): string | null {
  if (explicit && explicit !== 'piper') return explicit;
  const exe = process.platform === 'win32' ? 'piper.exe' : 'piper';
  const dirs = [
    ...(process.env.PATH ?? '').split(delimiter),
    join(homedir(), '.local', 'bin'),
  ].filter(Boolean);
  for (const d of dirs) if (existsSync(join(d, exe))) return join(d, exe);
  return null;
}

/** What `speak` gets: the piper command and the voices that are downloaded. Undefined when nothing can speak locally. */
export function piperConfig(store: ModelsHome, explicit?: string) {
  const binary = findPiper(explicit);
  if (!binary) return undefined;
  const model = (lang: 'id' | 'en') => {
    const v = PIPER_VOICES.find((x) => x.lang === lang);
    return v && hasPiperVoice(store, v) ? piperModelPath(store, v) : undefined;
  };
  const modelIndonesian = model('id');
  const modelEnglish = model('en');
  if (!modelIndonesian && !modelEnglish) return undefined;
  return { binary, modelIndonesian, modelEnglish };
}
