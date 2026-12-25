import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AppearancePatch,
  CommandLists,
  CommandModels,
  JarvisQuiet,
  NotificationEvent,
} from '@relay/shared';
import { del, get, post, postForStream, put } from './api';

/** The voice assistant's server side (`apps/server/src/http/routes/voice.ts`). */
export interface VoiceSettings {
  enabled: boolean;
  wakePhrase: string;
  setupDone: boolean;
  /** 1 = the old five-clip setup, 2 = the current one (Settings suggests running it again below 2). */
  setupVersion: number;
  suggestionDismissed: boolean;
  doubleConfirm: boolean;
  confirmAnswers: boolean;
  glow: boolean;
  talkWhileThinking: boolean;
  /** Hearing its name, Jarvis answers with a short line before it listens. */
  wakeReply: boolean;
  followUpSeconds: number;
  /** Jarvis says by itself when a chat needs you, a build ends, and so on. */
  reports: boolean;
  /** The kinds of news it keeps quiet about. */
  reportsOff: NotificationEvent[];
  model: string;
  voiceIndonesian: string;
  voiceEnglish: string;
  nativeListener: boolean;
  voiceLock: boolean;
  neuralWake: boolean;
  /** What the user's words do while Jarvis talks; each can be recorded in the setup. */
  stopWords: string[];
  pauseWords: string[];
  continueWords: string[];
  skipWords: string[];
  /** The Indonesian stop word of the older setup (its takes still count). */
  stopWordId: string;
}
export interface VoiceModelInfo {
  id: string;
  label: string;
  bytes: number;
  present: boolean;
}
export interface VoiceStatus {
  settings: VoiceSettings;
  usage: { path: string; bytes: number; files: number };
  clips: {
    wake: number;
    voice: number;
    /** Takes per command word, by slug. */
    words: Record<string, number>;
    needed: number;
    /** How many the setup asks for (`word`: per command word). */
    target: { wake: number; voice: number; word: number };
  };
  trained: {
    wake: boolean;
    voiceprint: boolean;
    neural: boolean;
    /** Which command words have a recording, by slug. */
    commands: Record<string, boolean>;
  };
  /** Changes when the command words are trained again. */
  commandsStamp: number;
  /** The voice lock's speaker model (required by the setup). */
  speaker: { present: boolean; bytes: number };
  models: VoiceModelInfo[];
  neural: { present: boolean; bytes: number };
  /** Where whisper.cpp, edge-tts and piper were looked for (the host agent in Docker, else this server) and what is there. */
  tools: {
    via: 'agent' | 'local';
    whisper: boolean;
    edge: boolean;
    piper: boolean;
    agentError?: string;
  };
  piper: { installed: boolean; voices: (VoiceModelInfo & { lang: 'id' | 'en' })[] };
  /** Chats and MRs Jarvis was asked to keep quiet about, until each one's `until`. */
  quiets: JarvisQuiet[];
}

export const voiceKeys = { status: ['voice'] as const };

export function useVoice() {
  return useQuery({ queryKey: voiceKeys.status, queryFn: () => get<VoiceStatus>('/api/voice') });
}

function useVoiceMutation<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => void qc.invalidateQueries({ queryKey: voiceKeys.status }),
  });
}

export const useSaveVoiceSettings = () =>
  useVoiceMutation((patch: Partial<VoiceSettings>) =>
    put<VoiceSettings>('/api/voice/settings', patch),
  );
/** `cmd_<slug>`: the takes of one command word (see `commandSlug`). */
export type ClipKind = 'wake' | 'voice' | `cmd_${string}`;

/** The four word lists of the settings, as the matcher takes them. */
export const commandListsOf = (s: VoiceSettings): CommandLists => ({
  stop: s.stopWords.some((w) => w === s.stopWordId) ? s.stopWords : [...s.stopWords, s.stopWordId],
  pause: s.pauseWords,
  continue: s.continueWords,
  skip: s.skipWords,
});
/** A clip, with the browser's speaker embedding when the model is here. Refused takes answer 422 `clip_outlier`. */
export const useAddVoiceClip = () =>
  useVoiceMutation((v: { kind: ClipKind; pcm: string; embedding?: number[] }) =>
    post<{ count: number }>('/api/voice/clips', v),
  );
/** No kind: every recording (a new setup). A kind: only that part. */
export const useClearVoiceClips = () =>
  useVoiceMutation((kind?: ClipKind) =>
    del(kind ? `/api/voice/clips?kind=${kind}` : '/api/voice/clips'),
  );
export const useTrainVoice = () =>
  useVoiceMutation(() => post<{ ok: true; neural: boolean }>('/api/voice/train', {}));
/** The command words' templates, matched in the browser. */
export const fetchCommands = () => get<{ commands: CommandModels }>('/api/voice/commands');
/** The consistency test's numbers, to tune the sound gate and the voice lock. */
export const calibrateVoice = (body: {
  hits: { distance: number | null; score: number | null }[];
  misses: { distance: number | null }[];
}) => post<{ gate: number | null; voiceThreshold: number | null }>('/api/voice/calibrate', body);
/** One background download (a speech model or an offline voice). `paused`: a half file waiting to continue. */
export interface VoiceDownload {
  id: string;
  label: string;
  received: number;
  total: number;
  status: 'running' | 'paused' | 'done' | 'failed' | 'cancelled';
  error?: string;
}
export const voiceDownloadsKey = ['voice', 'downloads'] as const;

/** Share of a download that has arrived, 0 to 100. */
export const downloadPercent = (j: Pick<VoiceDownload, 'received' | 'total'>): number =>
  j.total > 0 ? Math.min(100, Math.floor((j.received / j.total) * 100)) : 0;

/** The downloads; polls once a second while one is running and rests otherwise. */
export function useVoiceDownloads() {
  return useQuery({
    queryKey: voiceDownloadsKey,
    queryFn: () => get<{ downloads: VoiceDownload[] }>('/api/voice/downloads'),
    select: (r) => r.downloads,
    refetchInterval: (q) =>
      q.state.data?.downloads.some((j) => j.status === 'running') ? 1000 : false,
  });
}

function useDownloadMutation<V>(fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: voiceDownloadsKey });
      void qc.invalidateQueries({ queryKey: voiceKeys.status });
    },
  });
}
export const useDownloadVoiceModel = () =>
  useDownloadMutation((id: string) => post('/api/voice/models', { id, consent: true }));
export const useDownloadPiperVoice = () =>
  useDownloadMutation((id: string) => post('/api/voice/piper-voices', { id, consent: true }));
export const useDownloadSpeakerModel = () =>
  useDownloadMutation(() => post('/api/voice/speaker-model', { consent: true }));
export const useDownloadNeuralWake = () =>
  useDownloadMutation(() => post('/api/voice/neural', { consent: true }));
export const useCancelVoiceDownload = () =>
  useDownloadMutation((id: string) => post(`/api/voice/downloads/${id}/cancel`, {}));
export const useDeleteVoiceData = () => useVoiceMutation(() => del('/api/voice/data'));
export const openVoiceFolder = () => post<{ path: string }>('/api/voice/open-folder', {});

export interface WakeDetection {
  wake: boolean;
  /** The voice lock passed. */
  speaker: boolean;
  reason: 'ok' | 'not_phrase' | 'not_you';
  distance: number | null;
  score: number;
  /** What the speech model heard, when it was asked. */
  heard?: string;
  /** Barge mode, when the clip called Jarvis: the words after the name ("" for the name alone). */
  rest?: string;
}
/**
 * `verifyOnly`: the neural wake word already heard the name, so only the voice lock is checked. `embedding`: the
 * speaker model's view of the same clip, for the neural voice lock (without it the older lock decides).
 */
/**
 * While Jarvis talks, thinks or is paused: does this clip call it by name ("Hey Jarvis, stop")? No voice lock (its
 * own voice is mixed in); `rest` is what was said after the name.
 */
export const detectCall = (pcm: string) =>
  post<WakeDetection>('/api/voice/detect', { pcm, mode: 'barge' });
export const detectWake = (pcm: string, verifyOnly = false, embedding?: number[] | null) =>
  post<WakeDetection>('/api/voice/detect', {
    pcm,
    ...(verifyOnly ? { verifyOnly } : {}),
    ...(embedding ? { embedding } : {}),
  });
/** `hint`: a short barge-in word ('stop') or the resume word ('resume') is expected; the speech model is primed for it. */
export const transcribeVoice = (pcm: string, hint?: 'stop' | 'resume') =>
  post<{ text: string }>('/api/voice/transcribe', hint ? { pcm, hint } : { pcm });
/** The reply as the server makes it (MP3 from Edge's first bytes, or a WAV from piper); `lang` is the whole reply's. */
export const speakVoiceStream = (text: string, lang: 'id' | 'en', signal: AbortSignal) =>
  postForStream('/api/voice/speak/stream', { text, lang }, signal);
/** Opens the way to the voice service while Jarvis thinks (fire-and-forget). */
export const warmVoice = (lang: 'id' | 'en') =>
  post<{ ok: true }>('/api/voice/warm', { lang }).catch(() => undefined);

export interface JarvisAnswer {
  kind: 'reply' | 'done' | 'confirm' | 'cancelled' | 'reset';
  text: string;
  /** A Relay page this tab should open (the model's `open_page`). */
  navigate?: string;
  /** A language this tab should switch to (the model's `ui_language`). */
  setLang?: 'id' | 'en';
  /** Appearance settings to apply in this tab (the model's `ui_appearance`). */
  setAppearance?: AppearancePatch;
  /** An https link to open in a new tab (the model's `chat_action`). */
  openUrl?: string;
  /** A command to run in a chat, after the user's yes. */
  runAction?: { sessionId: string; command: string };
  /** A note Jarvis saved while answering (the model's `note_save`). */
  noteSaved?: string;
}
/** The user cut in while Jarvis was thinking: its chat turn stops, and the ask in flight answers `cancelled`. */
export const cancelJarvis = () => post<{ cancelled: boolean }>('/api/voice/cancel', {});
/** `page`: what this tab has open, so "approve this plan" knows the chat. */
/**
 * `interrupted`: the reply was cut off after this much of it was said (`spoken`), or the user cut in on `asked` before it
 * was answered (the new words are probably a reply to it, or replace it).
 */
/** `appearance`: this browser's Appearance settings, so Jarvis can toggle one or say what is on. */
export const askJarvis = (
  text: string,
  page?: string,
  interrupted?: { spoken: string; asked?: string },
  appearance?: AppearancePatch,
  /** The words follow a report Jarvis said by itself. */
  reported?: { line: string; urls: string[] },
) =>
  post<JarvisAnswer>('/api/voice/ask', {
    text,
    ...(page ? { page } : {}),
    ...(interrupted ? { interrupted } : {}),
    ...(appearance ? { appearance } : {}),
    ...(reported ? { reported } : {}),
  });
