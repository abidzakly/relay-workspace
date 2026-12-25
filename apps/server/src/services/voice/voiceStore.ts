import { mkdirSync, readdirSync, rmSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  DEFAULT_COMMAND_WORDS,
  JARVIS_REPORTS_OFF_BY_DEFAULT,
  NotificationEventSchema,
  normalizeWord,
  RETIRED_COMMAND_WORDS,
  type CommandAction,
} from '@relay/shared';
import type { ConfigStore } from '../../config/store';
import { JarvisNotes } from './jarvisNotes';
import { JarvisQuiets } from './jarvisQuiets';

const CommandWordList = (action: CommandAction) =>
  z
    .array(z.string().trim().min(1).max(30))
    .max(12)
    .default([...DEFAULT_COMMAND_WORDS[action]]);

/**
 * The voice assistant's data: everything lives under `<DATA_DIR>/voice/` on the machine that listens, so the
 * user can see it, open it and delete it. Command audio is never written here (it is discarded after transcription);
 * only the wake-phrase clips, the voiceprint and downloaded models are.
 */
export const VoiceSettingsSchema = z.object({
  /** Off by default. The first time it turns on, the web app opens the setup wizard. */
  enabled: z.boolean().default(false),
  /** The user's own wake phrase ("Jarvis", "Mang Jarwis"…). */
  wakePhrase: z.string().trim().min(1).max(40).default('Jarvis'),
  /** The wizard finished (clips recorded, models present). */
  setupDone: z.boolean().default(false),
  /**
   * Which setup made the current recordings: 1 = five name clips and the sound-based lock, 2 = ten name clips, read
   * sentences, the neural voice lock and the consistency test. Settings suggests running setup again below 2.
   */
  setupVersion: z.number().int().min(1).max(9).default(1),
  /** The first-launch suggestion card was dismissed. */
  suggestionDismissed: z.boolean().default(false),
  /** Changes (push, merge, comment…) need a second "yes" that says what will happen. */
  doubleConfirm: z.boolean().default(false),
  /** Answers to an agent's question card wait for a yes before they are sent (plans and permissions always do). */
  confirmAnswers: z.boolean().default(false),
  /** A Siri-style glow around the screen edges while Jarvis listens, thinks and talks. */
  glow: z.boolean().default(true),
  /** While an answer takes long, Jarvis says a short line ("one moment, reading your notes…") so it is not silent. */
  talkWhileThinking: z.boolean().default(true),
  /** Hearing its name, Jarvis answers at once with a short line ("Yes, I'm here"), then listens for the request. */
  wakeReply: z.boolean().default(true),
  /** Seconds after a reply during which no wake word is needed. */
  followUpSeconds: z.number().int().min(0).max(30).default(8),
  /** Jarvis says by itself when a chat needs you, a build or pipeline ends, and so on (`jarvisReports.ts`). */
  reports: z.boolean().default(true),
  /** The kinds of news it keeps quiet about. A list of what is off, so a new kind of notification is on from the start. */
  reportsOff: z.array(NotificationEventSchema).default([...JARVIS_REPORTS_OFF_BY_DEFAULT]),
  /** Cockpit model for the Jarvis chat; '' = the fast default. */
  model: z.string().max(80).default(''),
  /** Edge neural voices per language. */
  voiceIndonesian: z.string().max(80).default('id-ID-ArdiNeural'),
  voiceEnglish: z.string().max(80).default('en-US-AriaNeural'),
  /** Whether the host process also listens through its own microphone. */
  nativeListener: z.boolean().default(true),
  /**
   * The fast wake word (openWakeWord's "hey jarvis" network, run in the browser): on by default, used once its models
   * are downloaded and only when the phrase is "Jarvis" or "Hey Jarvis"; otherwise the speech model listens.
   */
  neuralWake: z.boolean().default(true),
  /** 2 = the fast wake word was turned on once for setups saved before it became the default. */
  neuralWakeVersion: z.number().int().min(1).max(9).default(1),
  /** Before words had their own lists: the Indonesian word recorded next to "stop". Still read, so old recordings carry over. */
  stopWordId: z.string().trim().min(1).max(30).default('berhenti'),
  /**
   * What the user's words do while Jarvis talks: `stopWords` end the conversation, `pauseWords` pause the reply,
   * `continueWords` go on from the cut sentence, `skipWords` drop the rest and open the mic. Each word can be recorded.
   */
  stopWords: CommandWordList('stop'),
  pauseWords: CommandWordList('pause'),
  continueWords: CommandWordList('continue'),
  skipWords: CommandWordList('skip'),
  /** 2 = the retired built-in words (`RETIRED_COMMAND_WORDS`) were taken out of the saved lists. */
  commandWordsVersion: z.number().int().min(1).max(9).default(1),
  /** Only the enrolled voice can trigger the assistant. */
  voiceLock: z.boolean().default(true),
});
export type VoiceSettings = z.infer<typeof VoiceSettingsSchema>;

/**
 * A partial update. Not `.partial()`: in zod 4 that keeps each field's `.default()`, so a patch of
 * `{ enabled: true }` would come back with every other setting reset to its default.
 */
export const VoiceSettingsPatchSchema = z
  .object(
    Object.fromEntries(
      Object.entries(VoiceSettingsSchema.shape).map(([k, v]) => [k, v.removeDefault().optional()]),
    ) as unknown as { [K in keyof VoiceSettings]: z.ZodOptional<z.ZodType<VoiceSettings[K]>> },
  )
  .strict();

const SETTINGS_KEY = 'voice.settings';
/** The settings version whose command lists no longer hold the retired built-in words. */
const COMMAND_WORDS_VERSION = 2;
/** 2 = the fast wake word became the default (`neuralWakeVersion`). */
const NEURAL_WAKE_VERSION = 2;
/** The settings row holding Jarvis's chat id (read by the Cockpit to keep that chat quiet). */
export const JARVIS_SESSION_STATE = 'voice.jarvisSession';
const JARVIS_KEY = JARVIS_SESSION_STATE;
const JARVIS_TOOLS_KEY = 'voice.jarvisTools';

/** The only part of the store the speech tools need: where the models are. The host agent has just this. */
export type ModelsHome = Pick<VoiceStore, 'modelsDir'>;

export interface VoiceUsage {
  path: string;
  bytes: number;
  files: number;
}

export class VoiceStore {
  readonly dir: string;
  /** What the user taught Jarvis; kept in a settings row, so "delete all voice data" leaves them. */
  readonly notes: JarvisNotes;
  /** The chats and MRs Jarvis keeps quiet about for now; a settings row too. */
  readonly quiets: JarvisQuiets;
  constructor(
    dataDir: string,
    private readonly config: ConfigStore,
  ) {
    this.dir = join(dataDir, 'voice');
    this.notes = new JarvisNotes(config);
    this.quiets = new JarvisQuiets(config);
  }

  get clipsDir(): string {
    return join(this.dir, 'clips');
  }
  get modelsDir(): string {
    return join(this.dir, 'models');
  }
  get voiceprintFile(): string {
    return join(this.dir, 'voiceprint.json');
  }
  /** The neural voice lock (centroid of the speaker model's embeddings); used instead of `voiceprint.json`. */
  get voiceprintNnFile(): string {
    return join(this.dir, 'voiceprint-nn.json');
  }
  /** The stop, Indonesian stop and resume words' templates (`CommandModels`), matched in the browser. */
  get commandsFile(): string {
    return join(this.dir, 'commands.json');
  }
  get wakeHeadFile(): string {
    return join(this.dir, 'wake-head.json');
  }

  ensure(): void {
    for (const d of [this.dir, this.clipsDir, this.modelsDir]) mkdirSync(d, { recursive: true });
  }

  getSettings(): VoiceSettings {
    const raw = this.config.getState<unknown>(SETTINGS_KEY);
    const s = VoiceSettingsSchema.parse(raw ?? {});
    if (
      s.commandWordsVersion >= COMMAND_WORDS_VERSION &&
      s.neuralWakeVersion >= NEURAL_WAKE_VERSION
    )
      return s;
    // No saved row: the defaults are already current.
    if (raw == null)
      return {
        ...s,
        commandWordsVersion: COMMAND_WORDS_VERSION,
        neuralWakeVersion: NEURAL_WAKE_VERSION,
      };
    let next: VoiceSettings = s;
    if (next.commandWordsVersion < COMMAND_WORDS_VERSION) {
      const retired = new Set(RETIRED_COMMAND_WORDS);
      const keep = (words: string[]) => words.filter((w) => !retired.has(normalizeWord(w)));
      next = {
        ...next,
        stopWords: keep(next.stopWords),
        pauseWords: keep(next.pauseWords),
        continueWords: keep(next.continueWords),
        skipWords: keep(next.skipWords),
        commandWordsVersion: COMMAND_WORDS_VERSION,
      };
    }
    // Interrupting by name is only quick with the fast wake word: it is turned on once; turning it off later sticks.
    if (next.neuralWakeVersion < NEURAL_WAKE_VERSION)
      next = { ...next, neuralWake: true, neuralWakeVersion: NEURAL_WAKE_VERSION };
    this.config.setState(SETTINGS_KEY, next);
    return next;
  }

  updateSettings(patch: Partial<VoiceSettings>): VoiceSettings {
    const next = VoiceSettingsSchema.parse({ ...this.getSettings(), ...patch });
    this.config.setState(SETTINGS_KEY, next);
    return next;
  }

  /** The Cockpit chat Jarvis lives in (one, kept across restarts). */
  getJarvisSessionId(): string | undefined {
    return this.config.getState<string>(JARVIS_KEY);
  }
  setJarvisSessionId(id: string | undefined): void {
    this.config.setState(JARVIS_KEY, id);
  }
  /** Which tool set the saved Jarvis chat was started with; an older chat is replaced on the next request. */
  getJarvisToolsVersion(): number {
    return this.config.getState<number>(JARVIS_TOOLS_KEY) ?? 0;
  }
  setJarvisToolsVersion(v: number | undefined): void {
    this.config.setState(JARVIS_TOOLS_KEY, v);
  }

  /** Disk use of the voice folder (what Settings shows next to the path). */
  usage(): VoiceUsage {
    let bytes = 0;
    let files = 0;
    const walk = (d: string): void => {
      if (!existsSync(d)) return;
      for (const name of readdirSync(d)) {
        const p = join(d, name);
        const s = statSync(p);
        if (s.isDirectory()) walk(p);
        else {
          bytes += s.size;
          files += 1;
        }
      }
    };
    walk(this.dir);
    return { path: this.dir, bytes, files };
  }

  /** Delete every recording, the voiceprint, the trained phrase and the models; the assistant goes back to "not set up". */
  deleteAll(): void {
    rmSync(this.dir, { recursive: true, force: true });
    this.updateSettings({ setupDone: false, enabled: false });
  }
}
