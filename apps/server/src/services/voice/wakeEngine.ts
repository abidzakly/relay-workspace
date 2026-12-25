import { statSync } from 'node:fs';
import { foldName, matchesName } from '@relay/shared';
import { loadVoicePrint, loadWake, verifyVoice, wakeGate, type WakeModel } from './wake';
import { loadNnPrint, verifyNn } from './voicePrintNn';

/** Why a candidate did not wake Jarvis; `ok` when it did. */
export type WakeReason = 'ok' | 'not_phrase' | 'not_you' | 'no_model';

export interface WakeResult {
  wake: boolean;
  /** The voice lock passed (always true when the lock is off). */
  speaker: boolean;
  reason: WakeReason;
  /** Sound distance to the recorded clips (lower is closer). */
  distance: number;
  /** Voice-lock cosine score. */
  score: number;
  /** What the speech model heard, when it was asked. */
  heard?: string;
}

/** One way of deciding that an utterance is the wake phrase said by the owner. */
export interface WakeEngine {
  readonly id: string;
  detect(pcm: Float32Array, embedding?: number[]): Promise<WakeResult>;
}

/** The name match lives in `@relay/shared` (the browser reads the words after the name too). */
export { foldName, matchesName };

export interface VoiceLockFiles {
  voiceprintFile: string;
  voiceprintNnFile: string;
}

/**
 * Who said it. The neural print decides when it exists and the browser sent the clip's embedding; otherwise the
 * older sound-based print (always trained alongside), and with neither the lock lets it through.
 */
export function checkVoice(
  f: VoiceLockFiles,
  pcm: Float32Array,
  embedding?: number[],
): { ok: boolean; score: number; by: 'nn' | 'mfcc' | 'none' } {
  const nn = embedding ? loadNnPrint(f.voiceprintNnFile) : undefined;
  if (nn && embedding) return { ...verifyNn(nn, embedding), by: 'nn' };
  const print = loadVoicePrint(f.voiceprintFile);
  if (print) return { ...verifyVoice(print, pcm), by: 'mfcc' };
  return { ok: true, score: 1, by: 'none' };
}

export interface WhisperConfirmDeps extends VoiceLockFiles {
  /** Reads the model files on demand, so a retrain is picked up. */
  wakeFile: string;
  voiceLock: () => boolean;
  /** The speech model, or undefined when none is downloaded. */
  stt: () => ((pcm: Float32Array, prompt: string) => Promise<string>) | undefined;
}

/**
 * Engine A: a loose sound gate over the user's clips, then the speech model confirms the words (the name is fuzzy
 * matched and primed as the prompt), then the voice lock decides who said it.
 */
export class WhisperConfirmEngine implements WakeEngine {
  readonly id = 'whisper';
  private cache: { mtime: number; model: WakeModel } | undefined;
  constructor(private readonly d: WhisperConfirmDeps) {}

  private model(): WakeModel | undefined {
    try {
      const mtime = statSync(this.d.wakeFile).mtimeMs;
      if (this.cache?.mtime === mtime) return this.cache.model;
      const model = loadWake(this.d.wakeFile);
      if (!model) return undefined;
      this.cache = { mtime, model };
      return model;
    } catch {
      return undefined;
    }
  }

  async detect(pcm: Float32Array, embedding?: number[]): Promise<WakeResult> {
    const model = this.model();
    if (!model)
      return { wake: false, speaker: true, reason: 'no_model', distance: Infinity, score: 0 };
    const gate = wakeGate(model, pcm);
    if (!gate.pass)
      return {
        wake: false,
        speaker: true,
        reason: 'not_phrase',
        distance: gate.distance,
        score: 0,
      };
    const stt = this.d.stt();
    if (!stt) throw new Error('no_stt');
    const heard = await stt(pcm, model.phrase);
    if (!matchesName(heard, model.phrase))
      return {
        wake: false,
        speaker: true,
        reason: 'not_phrase',
        distance: gate.distance,
        score: 0,
        heard,
      };
    const sp = this.d.voiceLock() ? checkVoice(this.d, pcm, embedding) : { ok: true, score: 1 };
    return {
      wake: sp.ok,
      speaker: sp.ok,
      reason: sp.ok ? 'ok' : 'not_you',
      distance: gate.distance,
      score: sp.score,
      heard,
    };
  }
}
