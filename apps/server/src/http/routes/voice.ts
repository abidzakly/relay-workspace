import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuditWriter } from '../../audit/auditLog';
import { HttpError, parseWith } from '../errors';
import { registerJarvisNotesRoutes } from './jarvisNotes';
import {
  hasModel,
  modelById,
  modelPath,
  VOICE_MODELS,
  type VoiceModel,
} from '../../services/voice/modelFetch';
import {
  NEURAL_BYTES,
  NEURAL_ID,
  hasNeural,
  neuralFile,
  neuralPath,
} from '../../services/voice/neuralModels';
import { VoiceRemote, type VoiceToolsStatus } from '../../services/voice/remote';
import { DownloadManager } from '../../services/voice/downloads';
import { WhisperMissingError, findWhisper, transcribe } from '../../services/voice/stt';
import {
  edgeSynthesize,
  findEdgeTts,
  speak,
  speakStream,
  warmEdge,
} from '../../services/voice/tts';
import {
  PIPER_VOICES,
  findPiper,
  hasPiperVoice,
  piperConfig,
  piperVoiceById,
} from '../../services/voice/piperVoices';
import {
  enrolVoice,
  loadVoicePrint,
  loadWake,
  saveVoicePrint,
  saveWake,
  trainWake,
  tuneGate,
} from '../../services/voice/wake';
import { WhisperConfirmEngine, checkVoice } from '../../services/voice/wakeEngine';
import {
  SPEAKER_BYTES,
  SPEAKER_ID,
  hasSpeakerModel,
  speakerModelPath,
} from '../../services/voice/speakerModel';
import {
  enrolNn,
  loadNnPrint,
  saveNnPrint,
  tuneNn,
  validEmbedding,
} from '../../services/voice/voicePrintNn';
import { dtw, mfcc, trimSilence } from '../../services/voice/dsp';
import {
  applyLists,
  commandSlug,
  coreName,
  migrateCommandModels,
  parseAppearance,
  splitAddress,
  trainCommand,
  wordsOf,
  type CommandLists,
  type CommandModels,
} from '@relay/shared';
import { floatToPcm16, pcm16ToFloat } from '../../services/voice/wav';
import type { JarvisSession } from '../../services/voice/jarvisSession';
import { VoiceSettingsPatchSchema, type VoiceStore } from '../../services/voice/voiceStore';

/** Voice assistant routes (private dashboard listener). Command audio is processed in memory and never stored. */

const Pcm = z.object({ pcm: z.string().min(1).max(900_000) }); // base64 16-bit 16 kHz mono
/** `verifyOnly`: the browser's neural wake word already heard the name; only the voice lock decides. */
/** The browser's speaker-model embedding of the same clip (256 numbers), for the neural voice lock. */
const Embedding = z.array(z.number().finite()).length(256);
/**
 * `barge`: Jarvis is talking, thinking or paused. No sound gate and no voice lock (its own voice is mixed into the
 * clip): the speech model reads it, and it counts only when it calls Jarvis by name; the words after the name return.
 */
const DetectBody = Pcm.extend({
  verifyOnly: z.boolean().optional(),
  mode: z.enum(['barge']).optional(),
  embedding: Embedding.optional(),
});
/** `stop`: a short word is expected (barge-in while Jarvis speaks). */
/** `resume`: Jarvis is paused and waits for "lanjut". */
const TranscribeBody = Pcm.extend({ hint: z.enum(['stop', 'resume']).optional() });
/** `cmd_<slug>`: the takes of one command word. */
const ClipKind = z.union([z.enum(['wake', 'voice']), z.string().regex(/^cmd_[a-z0-9_]{1,30}$/)]);
type ClipKind = z.infer<typeof ClipKind>;
const ClipBody = Pcm.extend({ kind: ClipKind, embedding: Embedding.optional() });
/** The consistency test's numbers: each name try (sound distance, voice score) and each stretch of speech without it. */
const CalibrateBody = z.object({
  hits: z
    .array(z.object({ distance: z.number().nullable(), score: z.number().nullable() }))
    .max(20),
  misses: z.array(z.object({ distance: z.number().nullable() })).max(40),
});

const floats = (b64: string) => pcm16ToFloat(Buffer.from(b64, 'base64'));
const MIN_CLIPS = 3;
/** What the setup asks for: ten name clips in different ways, five read sentences, six takes of each command. */
const TARGET = { wake: 10, voice: 5, word: 6 } as const;
/**
 * A new name take is refused as a bad take when its distance to the closest earlier take is over twice what the
 * earlier takes usually are from each other, and over an absolute floor. The floor keeps a very consistent voice
 * (takes almost identical) from refusing every normal variation; real repeats differ by about 1.3 to 2.0.
 */
const OUTLIER_FACTOR = 2;
const OUTLIER_FLOOR = 1.5;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

export interface VoiceRouteDeps {
  store: VoiceStore;
  /** The persistent Jarvis chat; absent = `/api/voice/ask` is not served. */
  jarvis?: JarvisSession;
  audit: AuditWriter;
  /** Whisper and piper executables; default to the names on PATH. */
  binaries?: { whisper?: string; piper?: string };
  /** Runs whisper, edge-tts and piper on the host agent when there is one (Docker); absent = on this server. */
  remote?: VoiceRemote;
}

export function registerVoiceRoutes(app: FastifyInstance, d: VoiceRouteDeps): void {
  registerJarvisNotesRoutes(app, d.store.notes);
  /** The command lists in use: the typed ones, with the old Indonesian stop word kept so its takes still count. */
  const commandLists = (): CommandLists => {
    const s = d.store.getSettings();
    const stop = s.stopWords.some((w) => commandSlug(w) === commandSlug(s.stopWordId))
      ? s.stopWords
      : [...s.stopWords, s.stopWordId];
    return {
      stop,
      pause: s.pauseWords,
      continue: s.continueWords,
      skip: s.skipWords,
    };
  };
  /** Takes recorded before words had their own: `stop-`, `stopId-` and `resume-` count for the word they were for. */
  const legacyPrefix = (kind: ClipKind): string | null => {
    if (!kind.startsWith('cmd_')) return null;
    const slug = kind.slice(4);
    const s = d.store.getSettings();
    if (slug === 'stop') return 'stop';
    if (slug === 'lanjut') return 'resume';
    if (slug === commandSlug(s.stopWordId)) return 'stopId';
    return null;
  };
  const clips = (kind: ClipKind) => {
    d.store.ensure();
    const legacy = legacyPrefix(kind);
    return readdirSync(d.store.clipsDir).filter(
      (f) =>
        f.endsWith('.pcm') &&
        (f.startsWith(`${kind}-`) || (!!legacy && f.startsWith(`${legacy}-`))),
    );
  };
  const readClips = (kind: ClipKind) =>
    clips(kind).map((f) => pcm16ToFloat(readFileSync(join(d.store.clipsDir, f))));
  /** The browser's embeddings stored next to the clips (`<clip>.emb.json`); clips without one are skipped. */
  const readEmbeddings = (kind: ClipKind): number[][] =>
    clips(kind).flatMap((f) => {
      try {
        const e = validEmbedding(
          JSON.parse(readFileSync(join(d.store.clipsDir, `${f}.emb.json`), 'utf8')),
        );
        return e ? [e] : [];
      } catch {
        return [];
      }
    });
  /** The trained words (old models carried over), each with what it does in the lists now. */
  const loadCommands = (): CommandModels => {
    try {
      if (!existsSync(d.store.commandsFile)) return {};
      const raw: unknown = JSON.parse(readFileSync(d.store.commandsFile, 'utf8'));
      return applyLists(
        migrateCommandModels(raw, d.store.getSettings().stopWordId),
        commandLists(),
      );
    } catch {
      return {};
    }
  };
  const lockFiles = {
    voiceprintFile: d.store.voiceprintFile,
    voiceprintNnFile: d.store.voiceprintNnFile,
  };
  const activeModel = () => VOICE_MODELS.find((m) => hasModel(d.store, m));
  const downloads = new DownloadManager(d.store);
  const remote = d.remote ?? new VoiceRemote(null);
  // Looked up per call, so installing whisper.cpp works without restarting Relay.
  const whisperBin = () => findWhisper(d.binaries?.whisper) ?? d.binaries?.whisper ?? 'whisper-cli';
  /** Speech to text: on the host agent when there is one, else (or if it is away) on this server. */
  const listen = (pcm: Float32Array, m: VoiceModel, prompt?: string): Promise<string> =>
    remote.run(
      (a) =>
        remote
          .transcribe(a, floatToPcm16(pcm).toString('base64'), m.id, prompt)
          .then((r) => r.text),
      () =>
        transcribe(pcm, {
          binary: whisperBin(),
          model: modelPath(d.store, m),
          ...(prompt ? { prompt } : {}),
        }),
    );
  /** Which of the three tools exist, and where they were looked for. */
  const toolsStatus = async (): Promise<VoiceToolsStatus> => {
    const a = await remote.agentTools();
    if ('tools' in a) return { via: 'agent', ...a.tools };
    return {
      via: 'local',
      whisper: findWhisper(d.binaries?.whisper) !== null,
      edge: findEdgeTts() !== null,
      piper: findPiper(d.binaries?.piper) !== null,
      ...(remote.hasAgent ? { agentError: a.error } : {}),
    };
  };
  const sttError = (e: unknown) =>
    e instanceof WhisperMissingError
      ? new HttpError(409, 'no_whisper', e.message)
      : new HttpError(502, 'stt_failed', e instanceof Error ? e.message : 'speech-to-text failed');

  app.get('/api/voice', async () => {
    const tools = await toolsStatus();
    return {
      settings: d.store.getSettings(),
      quiets: d.store.quiets.list(),
      usage: d.store.usage(),
      clips: {
        wake: clips('wake').length,
        voice: clips('voice').length,
        words: Object.fromEntries(
          wordsOf(commandLists()).map((w) => [w.slug, clips(`cmd_${w.slug}`).length]),
        ),
        needed: MIN_CLIPS,
        target: TARGET,
      },
      trained: {
        wake: !!loadWake(d.store.wakeHeadFile),
        voiceprint: !!loadVoicePrint(d.store.voiceprintFile),
        neural: !!loadNnPrint(d.store.voiceprintNnFile),
        commands: Object.fromEntries(
          wordsOf(commandLists()).map((w) => [w.slug, !!loadCommands()[w.slug]]),
        ),
      },
      /** Changes when the command words are trained again (the listener reloads them). */
      commandsStamp: existsSync(d.store.commandsFile) ? statSync(d.store.commandsFile).mtimeMs : 0,
      speaker: { present: hasSpeakerModel(d.store), bytes: SPEAKER_BYTES },
      models: VOICE_MODELS.map((m) => ({
        id: m.id,
        label: m.label,
        bytes: m.bytes,
        present: hasModel(d.store, m),
      })),
      neural: { present: hasNeural(d.store), bytes: NEURAL_BYTES },
      tools,
      piper: {
        installed: tools.piper,
        voices: PIPER_VOICES.map((v) => ({
          id: v.id,
          lang: v.lang,
          label: v.label,
          bytes: v.bytes,
          present: hasPiperVoice(d.store, v),
        })),
      },
    };
  });

  app.put('/api/voice/settings', async (req) => {
    const patch = parseWith(VoiceSettingsPatchSchema, req.body);
    const before = d.store.getSettings();
    const next = d.store.updateSettings(patch);
    d.audit.write({
      actor: 'user',
      action: 'settings.update',
      targetType: 'settings',
      targetId: 'voice',
      before: { enabled: before.enabled, doubleConfirm: before.doubleConfirm },
      after: { enabled: next.enabled, doubleConfirm: next.doubleConfirm },
    });
    return next;
  });

  // A recorded clip of the wake phrase or of the user's voice; kept in the visible voice folder.
  // A name clip far from the ones already recorded (a cough, a cut-off word, another word) is refused, so a bad
  // take does not loosen the phrase's sound gate. The first three are always kept: there is nothing to compare yet.
  app.post('/api/voice/clips', async (req) => {
    const b = parseWith(ClipBody, req.body);
    d.store.ensure();
    if (b.kind !== 'voice') {
      const have = readClips(b.kind)
        .map((c) => mfcc(trimSilence(c)))
        .filter((f) => f.length >= 20);
      if (have.length >= MIN_CLIPS) {
        const nn = (x: Float32Array[], pool: Float32Array[][]) =>
          Math.min(...pool.filter((o) => o !== x).map((o) => dtw(x, o)));
        const usual = median(have.map((h) => nn(h, have)));
        const f = mfcc(trimSilence(floats(b.pcm)));
        const far = f.length < 20 ? Infinity : nn(f, have);
        if (far > Math.max(usual * OUTLIER_FACTOR, OUTLIER_FLOOR))
          throw new HttpError(
            422,
            'clip_outlier',
            'This take sounds unlike the others; say the name again',
          );
      }
    }
    const name = `${b.kind}-${Date.now()}-${randomUUID().slice(0, 6)}.pcm`;
    writeFileSync(join(d.store.clipsDir, name), Buffer.from(b.pcm, 'base64'), { mode: 0o600 });
    if (b.embedding)
      writeFileSync(join(d.store.clipsDir, `${name}.emb.json`), JSON.stringify(b.embedding), {
        mode: 0o600,
      });
    return { count: clips(b.kind).length };
  });
  // Without `kind`: everything (a new setup). With it: only that part, re-recorded from Settings.
  app.delete('/api/voice/clips', async (req) => {
    const kind = (req.query as { kind?: string }).kind;
    if (kind !== undefined) {
      const k = parseWith(ClipKind, kind);
      d.store.ensure();
      for (const f of clips(k)) rmSync(join(d.store.clipsDir, f), { force: true });
      return { ok: true };
    }
    rmSync(d.store.clipsDir, { recursive: true, force: true });
    rmSync(d.store.wakeHeadFile, { force: true });
    rmSync(d.store.voiceprintFile, { force: true });
    rmSync(d.store.voiceprintNnFile, { force: true });
    rmSync(d.store.commandsFile, { force: true });
    d.store.ensure();
    d.store.updateSettings({ setupDone: false });
    return { ok: true };
  });

  // Learn the wake phrase and the voice from the recorded clips.
  app.post('/api/voice/train', async () => {
    const s = d.store.getSettings();
    let neural = false;
    try {
      saveWake(d.store.wakeHeadFile, trainWake(s.wakePhrase, readClips('wake')));
      // The wake clips also enrol the voice unless separate voice clips exist.
      const v = readClips('voice');
      saveVoicePrint(
        d.store.voiceprintFile,
        enrolVoice(v.length >= MIN_CLIPS ? v : readClips('wake')),
      );
      // The neural lock, from the embeddings the browser sent with the clips (absent = the older lock only).
      const names = readEmbeddings('wake');
      const sentences = readEmbeddings('voice');
      if (names.length + sentences.length >= MIN_CLIPS) {
        saveNnPrint(d.store.voiceprintNnFile, enrolNn(names, sentences));
        neural = true;
      } else rmSync(d.store.voiceprintNnFile, { force: true });
      // The command words, each from its own takes (a word with too few takes is left out).
      const commands: CommandModels = {};
      for (const w of wordsOf(commandLists())) {
        const takes = readClips(`cmd_${w.slug}`);
        if (takes.length >= MIN_CLIPS)
          commands[w.slug] = { word: w.word, action: w.action, ...trainCommand(takes) };
      }
      writeFileSync(d.store.commandsFile, JSON.stringify(commands), { mode: 0o600 });
    } catch (e) {
      throw new HttpError(422, 'train_failed', e instanceof Error ? e.message : 'training failed');
    }
    d.store.updateSettings({ setupDone: true });
    return { ok: true, neural };
  });

  // The command words' templates, for the browser to match while Jarvis talks or is paused.
  app.get('/api/voice/commands', async () => ({ commands: loadCommands() }));

  // The consistency test's results tune the sound gate and the voice lock to this voice and this microphone.
  app.post('/api/voice/calibrate', async (req) => {
    const b = parseWith(CalibrateBody, req.body);
    const model = loadWake(d.store.wakeHeadFile);
    if (!model) throw new HttpError(409, 'not_trained', 'The wake phrase is not trained yet');
    const dist = (x: { distance: number | null }) => x.distance ?? Infinity;
    const tuned = tuneGate(model, b.hits.map(dist), b.misses.map(dist));
    saveWake(d.store.wakeHeadFile, tuned);
    const nn = loadNnPrint(d.store.voiceprintNnFile);
    // Voice scores only from tries where the name was heard (a refused take has no score worth trusting).
    const scores = b.hits.flatMap((h) => (h.score === null ? [] : [h.score]));
    const lock = nn ? tuneNn(nn, scores) : undefined;
    if (lock) saveNnPrint(d.store.voiceprintNnFile, lock);
    return { gate: tuned.gate ?? null, voiceThreshold: lock?.threshold ?? null };
  });

  // Is this utterance the wake phrase, said by the enrolled voice? (The browser listener asks per candidate.)
  // Engine A: a loose sound gate, then the speech model confirms the words, then the voice lock.
  const engine = new WhisperConfirmEngine({
    wakeFile: d.store.wakeHeadFile,
    ...lockFiles,
    voiceLock: () => d.store.getSettings().voiceLock,
    stt: () => {
      const m = activeModel();
      if (!m) return undefined;
      return (pcm, prompt) => listen(pcm, m, prompt);
    },
  });
  app.post('/api/voice/detect', async (req) => {
    const body = parseWith(DetectBody, req.body);
    const pcm = floats(body.pcm);
    if (body.mode === 'barge') {
      const m = activeModel();
      if (!m) throw new HttpError(409, 'no_model', 'Download a speech model first');
      const name = coreName(d.store.getSettings().wakePhrase);
      const l = commandLists();
      // Primed with the call and the command words, so "Ok Jarvis, lanjut" comes out spelled as the lists have it.
      const prompt = `Hey ${name}. Ok ${name}, ${[...l.stop, ...l.pause, ...l.continue, ...l.skip].join(', ')}.`;
      let heard: string;
      try {
        heard = await listen(pcm, m, prompt);
      } catch (e) {
        throw sttError(e);
      }
      const call = splitAddress(heard, name);
      return {
        wake: !!call,
        speaker: true,
        reason: call ? 'ok' : 'not_phrase',
        distance: null,
        score: 1,
        heard,
        ...(call ? { rest: call.rest } : {}),
      };
    }
    if (body.verifyOnly) {
      const sp = d.store.getSettings().voiceLock
        ? checkVoice(lockFiles, pcm, body.embedding)
        : { ok: true, score: 1 };
      return {
        wake: sp.ok,
        speaker: sp.ok,
        reason: sp.ok ? 'ok' : 'not_you',
        distance: null,
        score: sp.score,
      };
    }
    let r;
    try {
      r = await engine.detect(pcm, body.embedding);
    } catch (e) {
      if (e instanceof Error && e.message === 'no_stt')
        throw new HttpError(409, 'no_model', 'Download a speech model first');
      throw sttError(e);
    }
    if (r.reason === 'no_model')
      throw new HttpError(409, 'not_trained', 'The wake phrase is not trained yet');
    return { ...r, distance: Number.isFinite(r.distance) ? r.distance : null };
  });

  // Speech to text, locally. The audio is not stored; only the text comes back.
  app.post('/api/voice/transcribe', async (req) => {
    const body = parseWith(TranscribeBody, req.body);
    const pcm = floats(body.pcm);
    const m = activeModel();
    if (!m) throw new HttpError(409, 'no_model', 'Download a speech model first');
    try {
      return {
        text: await listen(
          pcm,
          m,
          body.hint === 'stop'
            ? `${[...commandLists().stop, ...commandLists().pause, ...commandLists().skip].join('. ')}.`
            : body.hint === 'resume'
              ? `${[...commandLists().continue, ...commandLists().skip, ...commandLists().stop].join('. ')}.`
              : undefined,
        ),
      };
    } catch (e) {
      throw sttError(e);
    }
  });

  // One spoken request to Jarvis: the transcript in, the words to say out (and whether Jarvis waits for a yes).
  const AskBody = z.object({
    text: z.string().trim().min(1).max(2000),
    /** The page the tab that heard the user has open ("this chat"). */
    page: z.string().max(500).optional(),
    /**
     * The last reply was cut off after this much of it was said (`spoken`), or the user cut in on `asked` before
     * Jarvis answered it.
     */
    interrupted: z
      .object({ spoken: z.string().max(2000), asked: z.string().max(2000).optional() })
      .optional(),
    /** The tab's Appearance settings (theme, lightweight, …): values not allowed are dropped. */
    appearance: z.record(z.string(), z.unknown()).optional(),
    /** The words follow a report Jarvis said by itself: its line and the pages it was about. */
    reported: z
      .object({ line: z.string().max(1000), urls: z.array(z.string().max(500)).max(5) })
      .optional(),
  });
  app.post('/api/voice/ask', async (req) => {
    const { text, page, interrupted, appearance, reported } = parseWith(AskBody, req.body);
    const current = appearance ? parseAppearance(appearance).patch : undefined;
    if (!d.jarvis) throw new HttpError(404, 'no_jarvis', 'The assistant is not available here');
    if (!d.store.getSettings().enabled)
      throw new HttpError(409, 'voice_off', 'The voice assistant is off');
    try {
      return await d.jarvis.ask(
        text,
        page,
        interrupted?.spoken,
        current,
        interrupted?.asked,
        reported,
      );
    } catch (e) {
      throw new HttpError(
        502,
        'jarvis_failed',
        e instanceof Error ? e.message : 'Jarvis could not answer',
      );
    }
  });

  // The user cut in while Jarvis was thinking: its chat turn stops and the ask in flight answers `cancelled`.
  app.post('/api/voice/cancel', () => {
    if (!d.jarvis) throw new HttpError(404, 'no_jarvis', 'The assistant is not available here');
    return { cancelled: d.jarvis.cancel() };
  });

  const SpeakBody = z.object({ text: z.string().trim().min(1).max(1500) });
  app.post('/api/voice/speak', async (req) => {
    const { text } = parseWith(SpeakBody, req.body);
    const s = d.store.getSettings();
    try {
      const voices = { voiceIndonesian: s.voiceIndonesian, voiceEnglish: s.voiceEnglish };
      const a = await remote.run(
        (agent) => remote.speak(agent, text, voices),
        () =>
          speak(text, {
            ...voices,
            piper: piperConfig(d.store, d.binaries?.piper),
            edge: (t, v, sig) => edgeSynthesize(t, v, sig, findEdgeTts() ?? 'edge-tts'),
          }),
      );
      return {
        mime: a.mime,
        sampleRate: a.sampleRate,
        engine: a.engine,
        audio: a.data.toString('base64'),
      };
    } catch (e) {
      throw new HttpError(
        502,
        'tts_failed',
        e instanceof Error ? e.message : 'text-to-speech failed',
      );
    }
  });

  /**
   * The reply as it is made: Edge's MP3 from its first bytes, so the browser starts playing before the rest exists.
   * `lang` is the whole reply's language (one short sentence alone can be guessed wrong). Errors answer as JSON.
   */
  const StreamBody = SpeakBody.extend({ lang: z.enum(['id', 'en']).optional() });
  app.post('/api/voice/speak/stream', async (req, reply) => {
    const { text, lang } = parseWith(StreamBody, req.body);
    const s = d.store.getSettings();
    const ac = new AbortController();
    // The response side: a POST's request stream closes as soon as its body is read.
    reply.raw.on('close', () => ac.abort());
    const voices = { voiceIndonesian: s.voiceIndonesian, voiceEnglish: s.voiceEnglish };
    try {
      const a = await remote.run(
        (agent) => remote.speakStream(agent, text, { ...voices, lang }, ac.signal),
        () =>
          speakStream(
            text,
            {
              ...voices,
              lang,
              piper: piperConfig(d.store, d.binaries?.piper),
              binary: findEdgeTts() ?? 'edge-tts',
            },
            ac.signal,
          ),
      );
      return reply
        .type(a.mime)
        .header('cache-control', 'no-store')
        .header('x-voice-engine', a.engine)
        .send(a.body);
    } catch (e) {
      throw new HttpError(
        502,
        'tts_failed',
        e instanceof Error ? e.message : 'text-to-speech failed',
      );
    }
  });

  /** Called while Jarvis thinks: opens the way to Edge so the reply's first words come sooner. */
  app.post('/api/voice/warm', async (req) => {
    const { lang } = parseWith(z.object({ lang: z.enum(['id', 'en']) }), req.body);
    const s = d.store.getSettings();
    const voice = lang === 'id' ? s.voiceIndonesian : s.voiceEnglish;
    if (remote.hasAgent)
      await remote
        .run(
          (agent) => remote.warm(agent, voice),
          async () => void warmEdge(voice, findEdgeTts() ?? 'edge-tts'),
        )
        .catch(() => undefined);
    else warmEdge(voice, findEdgeTts() ?? 'edge-tts');
    return { ok: true };
  });

  // Model download only after the user saw the size and agreed. It runs in the background: the answer is the job,
  // and progress is read from GET /api/voice/downloads.
  const ModelBody = z.object({ id: z.string(), consent: z.literal(true) });
  const startDownload = (id: string) => {
    if (!downloads.known(id)) throw new HttpError(404, 'unknown_download', 'Unknown download');
    return downloads.start(id);
  };
  app.post('/api/voice/models', async (req) => {
    const b = parseWith(ModelBody, req.body);
    if (!modelById(b.id)) throw new HttpError(404, 'unknown_model', 'Unknown model');
    return startDownload(b.id);
  });

  // The offline voices: same rule, only after the user saw the size and agreed.
  app.post('/api/voice/piper-voices', async (req) => {
    const b = parseWith(ModelBody, req.body);
    if (!piperVoiceById(b.id)) throw new HttpError(404, 'unknown_voice', 'Unknown voice');
    return startDownload(b.id);
  });

  // The optional fast wake word: three small ONNX files, after the licence was shown and accepted.
  app.post('/api/voice/neural', async (req) => {
    parseWith(z.object({ consent: z.literal(true) }), req.body);
    return startDownload(NEURAL_ID);
  });
  // The voice lock's speaker model (required by the setup): one ONNX file the browser runs, served like the others.
  app.post('/api/voice/speaker-model', async (req) => {
    parseWith(z.object({ consent: z.literal(true) }), req.body);
    return startDownload(SPEAKER_ID);
  });
  app.get('/api/voice/speaker-model', async (_req, reply) => {
    if (!hasSpeakerModel(d.store))
      throw new HttpError(404, 'no_speaker_model', 'Model not downloaded');
    return reply
      .type('application/octet-stream')
      .header('cache-control', 'private, max-age=3600')
      .send(readFileSync(speakerModelPath(d.store)));
  });
  // The browser loads the models from here (they stay on this machine; nothing is fetched from a CDN).
  app.get('/api/voice/neural/:file', async (req, reply) => {
    const f = neuralFile((req.params as { file: string }).file);
    if (!f || !hasNeural(d.store)) throw new HttpError(404, 'no_neural', 'Model not downloaded');
    return reply
      .type('application/octet-stream')
      .header('cache-control', 'private, max-age=3600')
      .send(readFileSync(neuralPath(d.store, f.file)));
  });

  app.get('/api/voice/downloads', async () => ({ downloads: downloads.list() }));
  app.post('/api/voice/downloads/:id/cancel', async (req) => {
    const { id } = req.params as { id: string };
    if (!downloads.cancel(id)) throw new HttpError(404, 'unknown_download', 'No such download');
    return { ok: true };
  });

  app.post('/api/voice/open-folder', async () => {
    d.store.ensure();
    const cmd =
      process.platform === 'darwin'
        ? 'open'
        : process.platform === 'win32'
          ? 'explorer'
          : 'xdg-open';
    execFile(cmd, [d.store.dir], () => undefined);
    return { path: d.store.dir };
  });

  app.delete('/api/voice/data', async () => {
    d.store.deleteAll();
    d.audit.write({
      actor: 'user',
      action: 'voice.delete',
      targetType: 'settings',
      targetId: 'voice',
    });
    return { ok: true };
  });
}
