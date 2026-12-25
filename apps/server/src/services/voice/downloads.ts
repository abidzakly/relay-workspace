import {
  hasNeural,
  fetchNeural,
  NEURAL_BYTES,
  NEURAL_FILES,
  NEURAL_ID,
  NEURAL_LABEL,
  neuralPath,
} from './neuralModels';
import { existsSync, rmSync, statSync } from 'node:fs';
import { fetchModel, hasModel, modelPath, VOICE_MODELS } from './modelFetch';
import { PIPER_VOICES, fetchPiperVoice, hasPiperVoice, piperModelPath } from './piperVoices';
import {
  SPEAKER_BYTES,
  SPEAKER_ID,
  SPEAKER_LABEL,
  fetchSpeakerModel,
  hasSpeakerModel,
  speakerModelPath,
} from './speakerModel';
import type { VoiceStore } from './voiceStore';

export type DownloadStatus = 'running' | 'paused' | 'done' | 'failed' | 'cancelled';

/** One download as the UI sees it. `paused` = a half file from an earlier run that Download continues. */
export interface DownloadJob {
  id: string;
  label: string;
  received: number;
  total: number;
  status: DownloadStatus;
  error?: string;
}

interface Target {
  id: string;
  label: string;
  bytes: number;
  present: () => boolean;
  /** Where the `.part` files live, to count a half download. */
  parts: string[];
  run: (o: { onProgress: (r: number, t: number) => void; signal: AbortSignal }) => Promise<void>;
}

/** Everything the wizard can download, by id (the same ids as `/api/voice`). */
export function downloadTargets(store: VoiceStore, fetchFn: typeof fetch = fetch): Target[] {
  return [
    ...VOICE_MODELS.map((m): Target => ({
      id: m.id,
      label: m.label,
      bytes: m.bytes,
      present: () => hasModel(store, m),
      parts: [`${modelPath(store, m)}.part`],
      run: (o) => fetchModel(store, m, fetchFn, o),
    })),
    ...PIPER_VOICES.map((v): Target => ({
      id: v.id,
      label: v.label,
      bytes: v.bytes,
      present: () => hasPiperVoice(store, v),
      parts: [`${piperModelPath(store, v)}.part`],
      run: (o) => fetchPiperVoice(store, v, fetchFn, o),
    })),
    {
      id: SPEAKER_ID,
      label: SPEAKER_LABEL,
      bytes: SPEAKER_BYTES,
      present: () => hasSpeakerModel(store),
      parts: [`${speakerModelPath(store)}.part`],
      run: (o) => fetchSpeakerModel(store, fetchFn, o),
    },
    {
      id: NEURAL_ID,
      label: NEURAL_LABEL,
      bytes: NEURAL_BYTES,
      present: () => hasNeural(store),
      parts: NEURAL_FILES.map((f) => `${neuralPath(store, f.file)}.part`),
      run: (o) => fetchNeural(store, fetchFn, o),
    },
  ];
}

/**
 * The background downloads. Jobs live in memory; a half file on disk (`.part`) shows as `paused` after a restart,
 * and starting it again continues from the bytes already there.
 */
export class DownloadManager {
  private readonly jobs = new Map<string, DownloadJob>();
  private readonly aborts = new Map<string, AbortController>();
  private readonly targets: Target[];

  constructor(
    private readonly store: VoiceStore,
    fetchFn: typeof fetch = fetch,
  ) {
    this.targets = downloadTargets(store, fetchFn);
  }

  known(id: string): boolean {
    return this.targets.some((t) => t.id === id);
  }

  start(id: string): DownloadJob {
    const t = this.targets.find((x) => x.id === id);
    if (!t) throw new Error('unknown download');
    const live = this.jobs.get(id);
    if (live?.status === 'running') return live;
    const job: DownloadJob = {
      id,
      label: t.label,
      received: this.partSize(t),
      total: t.bytes,
      status: 'running',
    };
    this.jobs.set(id, job);
    const ac = new AbortController();
    this.aborts.set(id, ac);
    void t
      .run({
        signal: ac.signal,
        onProgress: (r, total) => {
          job.received = r;
          if (total) job.total = total;
        },
      })
      .then(() => {
        job.status = 'done';
        job.received = job.total;
      })
      .catch((e: unknown) => {
        if (ac.signal.aborted && job.status === 'cancelled') return;
        job.status = 'failed';
        job.error = e instanceof Error ? e.message : 'download failed';
      })
      .finally(() => this.aborts.delete(id));
    return job;
  }

  /** Stops the download and removes its half file. */
  cancel(id: string): boolean {
    const t = this.targets.find((x) => x.id === id);
    if (!t) return false;
    const job = this.jobs.get(id);
    if (job?.status === 'running') {
      job.status = 'cancelled';
      this.aborts.get(id)?.abort();
    }
    // Wait a tick for the stream to close its file before deleting it.
    setTimeout(() => t.parts.forEach((p) => rmSync(p, { force: true })), 50);
    if (!job) return t.parts.some((p) => existsSync(p));
    return true;
  }

  list(): DownloadJob[] {
    const out = new Map(this.jobs);
    for (const t of this.targets) {
      if (out.has(t.id) || t.present()) continue;
      const size = this.partSize(t);
      if (size > 0)
        out.set(t.id, {
          id: t.id,
          label: t.label,
          received: size,
          total: t.bytes,
          status: 'paused',
        });
    }
    return [...out.values()];
  }

  private partSize(t: Target): number {
    let n = 0;
    for (const p of t.parts) {
      try {
        n += statSync(p).size;
      } catch {
        /* no half file */
      }
    }
    return n;
  }
}
