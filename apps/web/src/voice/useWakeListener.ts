import { useEffect, useRef } from 'react';
import {
  coreName,
  echoesReply,
  guessLanguage,
  matchCommand,
  matchesName,
  prepareCommands,
  type CommandAction,
  type CommandLists,
  type PreparedCommands,
} from '@relay/shared';
import {
  askJarvis,
  cancelJarvis,
  detectCall,
  detectWake,
  fetchCommands,
  transcribeVoice,
  warmVoice,
  type WakeDetection,
} from '@/lib/voiceApi';
import { describeError } from '@/lib/api';
import { openMic, rms, toPcm16Base64, type MicHandle } from './recorder';
import {
  isSpeaking,
  pauseSpeaking,
  PlaybackBlockedError,
  speak,
  spokenSoFar,
  stopSpeaking,
} from './speaker';
import { classifyCommand, DEFAULT_LISTS } from './commandWords';
import { createOrtRunner, NeuralWake, Trigger } from './neuralWake';
import { speakerEmbedding } from './speakerId';
import { pickFiller, startFillers, type FillerKey } from './fillerLines';
import { toast } from '@/components/toast';
import { useVoiceState, type WakeHint } from './voiceState';
import { setMicLevel } from './voiceLevel';
import { matchPageIntent } from './pageIntent';
import { applyAppearance, currentAppearance } from './appearance';
import { interruptedFor, thinkUntilCut, type CutIn } from './thinking';
import { Segmenter } from './segmenter';
import { claimReports, tabElection, useReportQueue, type Report } from './reportQueue';
import { withoutAck, type WakeLineKind } from './wakeLines';

const COMMAND_END_MS = 900;
const COMMAND_MAX_MS = 15_000;
const WAKE_WAIT_MS = 6000;
/** The words after a call are read with the recorded templates first when they are this short (a command word). */
const CALL_WORD_MAX_MS = 2000;
/** Clips read at once while Jarvis talks; more wait for the next phrase rather than piling up on the speech model. */
const MAX_CALLS_IN_FLIGHT = 2;
/** A confirmation ("yes") must be answerable even when the follow-up window is switched off. */
const CONFIRM_WAIT_MS = 8000;
/** Is this short transcript, said over Jarvis, a stop (ends the conversation)? Kept for the tests and the fallback. */
export function isStopCommand(text: string, lists: CommandLists = DEFAULT_LISTS): boolean {
  return classifyCommand(text, lists) === 'stop';
}

/** Is this short transcript, heard while Jarvis is paused, a "continue"? */
export function isResumeCommand(text: string, lists: CommandLists = DEFAULT_LISTS): boolean {
  return classifyCommand(text, lists) === 'continue';
}

/** How long a paused reply waits for "lanjut" before it is dropped. */
export const PAUSE_MS = 30_000;

/**
 * How a pause ends: "continue" (hear the rest), "skip" (drop the rest, the mic opens), the name (the same, and the rest
 * can still be resumed), or "stop" / the time running out (drop it and end). Every spoken one starts with the name.
 */
type PauseEnd = 'resume' | 'skip' | 'wake' | 'drop';

type Mode = 'idle' | 'capture' | 'busy';

export interface ListenerOptions {
  /** Seconds after a reply with no wake phrase needed (0 = off). */
  followUpSeconds: number;
  /** The wake phrase: while Jarvis talks, thinks or is paused, only a call by this name ("Hey Jarvis, …") cuts in. */
  wakePhrase?: string;
  /**
   * Hear the name with the fast neural model (the phrase is "Jarvis" or "Hey Jarvis", the models are downloaded and
   * the user turned it on). Otherwise, and if the models fail to load, the speech-model path is used.
   */
  neural?: boolean;
  /** The neural voice lock is trained and on: each checked clip goes with its speaker-model embedding. */
  neuralLock?: boolean;
  /** Changes when the command words are trained again: their templates are loaded again. */
  commandsStamp?: number;
  /** What the user's words do (stop, pause, continue, skip); the defaults until the settings load. */
  commandLists?: CommandLists;
  /** Opens a Relay page in this tab (the one that heard the command). */
  navigate?: (path: string) => void;
  /** Switch the UI and AI language (Jarvis's `ui_language`). */
  setLang?: (lang: 'id' | 'en') => void;
  /** Open an https link in a new tab. */
  openUrl?: (url: string) => void;
  /** Fill and run a command in a chat's terminal. */
  runAction?: (sessionId: string, command: string) => void;
  /** What to say when a page opens: "Opening Overview" in the language the user spoke. */
  openingLine?: (pageKey: string, lang: 'id' | 'en') => string;
  /** A filler line to say while a slow answer is on its way (setting "Talk while thinking"); absent = stay quiet. */
  fillerLine?: (key: FillerKey, lang: 'id' | 'en') => string;
  /** The notice title when Jarvis saved a note. */
  noteSavedTitle?: () => string;
  /**
   * Background reports (Settings → Jarvis → Reports): the waiting `jarvis.report`s as one spoken line. Absent = this
   * tab never says them.
   */
  reportLine?: (reports: readonly Report[]) => string;
  /** The short line said when the name alone is heard (setting "Answer when called"); absent = listen without a word. */
  wakeLine?: (kind: WakeLineKind) => { text: string; lang: 'id' | 'en' };
}

/**
 * What Jarvis says when it hears a call: `wake` when the name woke it from idle, `barge` when the name alone cut a
 * reply, a pause or its thinking. Nothing when words came with the name (a command or a request: it acts on them), or
 * when the name was said over its reply to the name (so the name never answers itself).
 */
export function replyForName(
  when: 'idle' | 'talking' | 'thinking' | 'paused' | 'replying',
  rest = '',
): WakeLineKind | null {
  if (when === 'replying' || rest.trim()) return null;
  return when === 'idle' ? 'wake' : 'barge';
}

/** After the name, how long Jarvis waits to hear whether more words follow before it answers. */
const ACK_GAP_MS = 350;
/** Your voice heard over its reply to the name for this long: what was recorded is the start of the request. */
const ACK_HEARD_MS = 200;

/** How often a waiting report checks whether Jarvis is free (besides on every new report). */
const REPORT_CHECK_MS = 2000;

/** The last two seconds of audio, kept to hand to the voice lock when the neural model fires. */
const RING_SAMPLES = 32_000;

/** What to tell the user about a candidate that did not wake Jarvis (null = nothing, it was not speech to us). */
export function hintFor(r: WakeDetection): WakeHint | null {
  if (r.wake) return null;
  if (r.reason === 'not_you') return { kind: 'notYou' };
  if (r.reason === 'not_phrase' && r.heard) return { kind: 'notName', heard: r.heard };
  return null;
}

/** What the voice lock hears after the neural model fires: the name itself, not two seconds of whatever came before. */
const VERIFY_SAMPLES = 19_200; // 1.2 s

const join = (parts: Float32Array[]): Float32Array => {
  const out = new Float32Array(parts.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of parts) {
    out.set(c, o);
    o += c.length;
  }
  return out;
};

/**
 * Listens in this tab through one open microphone and runs the whole conversation:
 *  wake phrase (checked on the server against your phrase and voice) → record the command → local speech-to-text →
 *  Jarvis (the persistent Cockpit chat) → spoken reply → a follow-up window without the wake phrase.
 * While Jarvis speaks, thinks or is paused, only a call by name cuts in, like "Hey Siri": "Hey Jarvis" / "Ok Jarvis" /
 * "Jarvis" alone stops it and listens; with a command after it ("Ok Jarvis, stop", "Jarvis, tunggu", "Jarvis lanjut")
 * it does that; with other words they are the next request. Bare words never act, so its own voice in the speakers
 * cannot cut it off. Command audio is dropped once it is text.
 */
export function useWakeListener(active: boolean, opts: ListenerOptions) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const neural = !!opts.neural;
  /** The stop and resume words' templates (empty until loaded, or when none were recorded). */
  const commandsRef = useRef<PreparedCommands>({});
  const stamp = opts.commandsStamp ?? 0;

  useEffect(() => {
    if (!active) return;
    let live = true;
    fetchCommands()
      .then((r) => {
        if (live) commandsRef.current = prepareCommands(r.commands);
      })
      .catch(() => undefined); // without templates the speech model still hears "stop" and "lanjut"
    return () => {
      live = false;
    };
  }, [active, stamp]);

  useEffect(() => {
    if (!active) return;
    const st = useVoiceState.getState;
    let mic: MicHandle | null = null;
    let dead = false;
    let mode: Mode = 'idle';
    const seg = new Segmenter();
    // Command capture.
    let cap: {
      parts: Float32Array[];
      started: boolean;
      waited: number;
      quiet: number;
      ms: number;
      waitMs: number;
      done: (pcm: Float32Array | null) => void;
    } | null = null;
    /** A wake check in flight while idle (a second one waits for it). */
    let checking = false;
    /** A conversation is running (between the wake and its end): an idle wake check must not start another. */
    let conversing = false;
    let stopped = false;
    /** Jarvis was cut off by its name: listen for the command even when the follow-up window is off. */
    let bargedIn = false;
    /**
     * The audio since the fast model heard the name cut in: the words after it ("stop", the request) are kept until
     * the command capture takes them as its start, so none are lost while Jarvis stops. Null = none.
     */
    let lead: Float32Array[] | null = null;
    /** The words said after the name in the same breath ("Hey Jarvis, buka overview"): the next request, as text. */
    let pendingRequest: string | null = null;
    /** What was left of the reply when the name cut it: "Jarvis, lanjut" goes on from there. */
    let cutRest: string | null = null;
    /** What Jarvis is saying now (the reply or a filler line): a call heard in it is its own echo. */
    let replyText = '';
    /** Bumped when Jarvis starts saying or thinking something, and when a call acts: a late answer for an older one is dropped. */
    let epoch = 0;
    /** Clips being read for a call while Jarvis talks. */
    let callsInFlight = 0;
    // The fast neural wake word (optional): audio goes through the model on every frame while idle.
    let neuralOn = false;
    let ring = new Float32Array(0);
    let neuralQueue: Promise<void> = Promise.resolve();
    let neuralBacklog = 0;
    /** "pause" held the reply: what is left to say (from the cut sentence). Null = not paused. */
    let pausedRest: string | null = null;
    /** While paused: ends the pause (set by `waitWhilePaused`). */
    let pausedDecide: ((r: PauseEnd) => void) | null = null;
    /** What had been said when the reply was paused. */
    let pausedSpoken = '';
    /** What had been said of the last reply when it was cut: the next words are probably an answer to it. */
    let cutSpoken: string | null = null;
    /** Jarvis is thinking on an answer: a call by name cuts it off. */
    let thinking: ((how: CutIn) => void) | null = null;
    /** The request the user cut in on before Jarvis answered it, for the next ask. */
    let stoppedAsk: string | null = null;
    /** Jarvis is talking or thinking: a call by name now cuts in. */
    const busyTalking = () => isSpeaking() || thinking !== null;
    /** The report the follow-up answers, for the next ask only. */
    let reported: { line: string; urls: string[] } | null = null;
    /**
     * The last report said with no reply after it (Jarvis does not listen after a report): the next call by name
     * carries it to its first ask, so "open that MR" knows which one.
     */
    let lastReport: { line: string; urls: string[] } | null = null;
    const lists = () => optsRef.current.commandLists ?? DEFAULT_LISTS;
    const phrase = () => optsRef.current.wakePhrase ?? 'Jarvis';
    /** The name alone cut a reply, a pause or the thinking: answer it ("Yes?") before listening. */
    let ackDue = false;
    /** The reply to the name is playing (a call heard over it starts nothing). */
    let acking = false;
    /** While Jarvis waits or says its reply to the name: how long your voice was heard (the microphone keeps recording). */
    let ackWatch: { echo: number; youMs: number; saying: boolean } | null = null;
    /** The reply to the name that the next capture was recorded over: its echo is taken out of the transcript. */
    let ackLine: string | null = null;

    /** Records the next utterance; null when nothing is said within `waitMs`. */
    const capture = (waitMs: number): Promise<Float32Array | null> =>
      new Promise((resolve) => {
        mode = 'capture';
        // After the fast model heard the name, what was said since is the command's start.
        const seed = lead && lead.length > 0 ? lead : null;
        lead = null;
        cap = seed
          ? {
              parts: seed,
              started: true,
              waited: 0,
              quiet: 0,
              ms: seed.reduce((n, c) => n + (c.length / 16_000) * 1000, 0),
              waitMs,
              done: resolve,
            }
          : { parts: [], started: false, waited: 0, quiet: 0, ms: 0, waitMs, done: resolve };
      });

    /** Paused: waits for "Jarvis, lanjut", the name, or "Jarvis, stop", at most `PAUSE_MS`. */
    const waitWhilePaused = () =>
      new Promise<PauseEnd>((resolve) => {
        st().setPhase('paused');
        st().setPausedUntil(Date.now() + PAUSE_MS);
        seg.reset();
        const end = (r: PauseEnd) => {
          clearTimeout(timer);
          pausedDecide = null;
          st().setPausedUntil(null);
          st().setPauseControls(null);
          resolve(r);
        };
        const timer = setTimeout(() => end('drop'), PAUSE_MS);
        pausedDecide = end;
        st().setPauseControls({ resume: () => end('resume'), skip: () => end('skip') });
      });

    /**
     * Says the reply; "Jarvis, tunggu" pauses it, and "Jarvis, lanjut" goes on from the sentence it was cut in.
     * `again`: the rest of a reply already on the card (said again after a cut), so no new card line. `held`: start
     * paused on it (the user said "Jarvis, tunggu" right after cutting it off).
     */
    const say = async (text: string, o: { again?: boolean; held?: boolean } = {}) => {
      st().setPhase('speaking', text);
      if (!o.again) st().addTurn({ who: 'jarvis', text });
      let toSay = text;
      let held = !!o.held;
      for (;;) {
        pausedRest = null;
        let rest: string | null;
        if (held) {
          held = false;
          pausedSpoken = '';
          rest = toSay;
        } else {
          replyText = toSay;
          epoch++;
          const ok = await sayOnce(toSay);
          replyText = '';
          rest = pausedRest as string | null;
          pausedRest = null;
          if (!ok || rest === null || dead) return;
        }
        const next = await waitWhilePaused();
        if (dead) return;
        if (next === 'resume') {
          st().setPhase('speaking', rest);
          toSay = rest;
          continue;
        }
        if (next === 'wake' || next === 'skip') {
          bargedIn = true; // the mic opens; "Jarvis, lanjut" after the name still goes on with the rest
          cutRest = next === 'wake' ? rest : null;
          cutSpoken = pausedSpoken || null;
        } else stopped = true;
        return;
      }
    };

    /** False when no voice could play it (the island says why). */
    const sayOnce = async (text: string): Promise<boolean> => {
      try {
        await speak(text);
        return true;
      } catch (e) {
        st().failLastReply(e instanceof PlaybackBlockedError ? 'playBlocked' : describeError(e));
        // No voice at all (the server's and the browser's both failed) or the browser blocked sound: the island says
        // why at once, and keeps saying it through the follow-up window, so a silent Jarvis is never a mystery.
        flashHint(
          e instanceof PlaybackBlockedError
            ? { kind: 'playBlocked' }
            : { kind: 'problem', message: describeError(e) },
        );
        return false;
      }
    };

    /** The command a short clip said right after a call, by the recorded words (no speech model needed). */
    const wordAfterCall = (pcm: Float32Array): CommandAction | null =>
      (pcm.length / 16_000) * 1000 <= CALL_WORD_MAX_MS
        ? (matchCommand(commandsRef.current, pcm)?.action ?? null)
        : null;

    /**
     * The short reply to the name ("Yes, I'm here" / "Yes?"). The microphone records from the name on: words said
     * right after the name skip the line, and words said over it are the request (its echo is taken out later).
     */
    const ack = async (kind: WakeLineKind) => {
      const line = optsRef.current.wakeLine?.(kind);
      if (!line || dead || stopped) return;
      lead ??= [];
      const watch = { echo: -1, youMs: 0, saying: false };
      ackWatch = watch;
      try {
        await new Promise((r) => setTimeout(r, ACK_GAP_MS));
        // Still talking after the name ("Jarvis, stop" in one breath): no line over it.
        if (dead || stopped || !lead || watch.youMs >= ACK_HEARD_MS / 2) return;
        watch.saying = true;
        acking = true;
        st().setPhase('speaking', line.text);
        try {
          await speak(line.text, line.lang);
        } catch (e) {
          flashHint(
            e instanceof PlaybackBlockedError
              ? { kind: 'playBlocked' }
              : { kind: 'problem', message: describeError(e) },
          );
        }
        if (dead) return;
        if (watch.youMs >= ACK_HEARD_MS && lead) ackLine = line.text;
        else lead = null; // only its own line was heard: listen afresh
      } finally {
        acking = false;
        ackWatch = null;
      }
    };

    /** The name alone cut what Jarvis was doing: answer it, then listen. */
    const ackBarge = async () => {
      if (!ackDue) return;
      ackDue = false;
      await ack('barge');
    };

    /** One exchange after the wake phrase, then follow-ups until the user stops talking. */
    const conversation = async (firstWaitMs: number) => {
      let waitMs = firstWaitMs;
      for (;;) {
        await ackBarge();
        if (dead) return;
        if (stopped) break;
        /** The last reply (or the thinking) was cut by a call: a command word now acts on it. */
        const afterCall = bargedIn;
        let text: string;
        let said: CommandAction | null;
        const typed = pendingRequest;
        pendingRequest = null;
        if (typed) {
          // Said after the name in the same breath: no need to hear it again.
          lead = null;
          mode = 'busy';
          text = typed;
          said = null;
        } else {
          st().setPhase('listening');
          const pcm = await capture(waitMs);
          if (dead) return;
          mode = 'busy';
          if (!pcm) break;
          const over = ackLine;
          ackLine = null;
          // Recorded over the reply to the name: its echo makes the clip too long for the recorded words.
          const word = afterCall && !over ? wordAfterCall(pcm) : null;
          if (word) {
            text = '';
            said = word;
          } else {
            st().setPhase('thinking');
            text = (await transcribeVoice(toPcm16Base64(pcm))).text;
            if (dead) return;
            if (over) {
              text = withoutAck(text, over, phrase());
              if (!text) continue; // only its own line (or the name) was heard: listen again
            }
            if (!text) break;
            said = classifyCommand(text, lists());
          }
        }
        // A bare command word here is not a question for Jarvis: "stop" ends the conversation.
        if (said === 'stop') break;
        if (said) {
          // Right after the name cut the reply: "lanjut" goes on with it, "tunggu" holds it there.
          const rest = cutRest;
          cutRest = null;
          if (afterCall && rest && (said === 'continue' || said === 'pause')) {
            mode = 'idle';
            bargedIn = false;
            await say(rest, { again: true, held: said === 'pause' });
            waitMs = optsRef.current.followUpSeconds * 1000;
            if (bargedIn) waitMs = Math.max(waitMs, WAKE_WAIT_MS);
            if (waitMs <= 0 || stopped) break;
          }
          continue;
        }
        cutRest = null;
        st().setPhase('thinking', text);
        st().addTurn({ who: 'you', text });
        void warmVoice(guessLanguage(text)); // the voice service wakes while Jarvis thinks
        const { navigate, openingLine } = optsRef.current;
        // A plain "open <page>" needs no model: open it here and say so.
        const intent = navigate && openingLine ? matchPageIntent(text) : null;
        if (intent && navigate && openingLine) {
          navigate(intent.page.path);
          mode = 'idle';
          bargedIn = false;
          await say(openingLine(intent.page.key, intent.lang));
          waitMs = optsRef.current.followUpSeconds * 1000;
          if (bargedIn) waitMs = Math.max(waitMs, WAKE_WAIT_MS);
          if (waitMs <= 0 || stopped) break;
          continue;
        }
        // The last reply was cut off (or the last request stopped): that tells Jarvis what these words probably answer.
        const interrupted = interruptedFor(cutSpoken, stoppedAsk);
        cutSpoken = null;
        stoppedAsk = null;
        const after = reported ?? undefined;
        reported = null;
        // A slow answer: a short line after 4 s and another every 10 s, in the language the user spoke.
        const fillerLine = optsRef.current.fillerLine;
        let lastFiller: FillerKey | null = null;
        const fillers = fillerLine
          ? startFillers({
              line: () => {
                lastFiller = pickFiller(lastFiller);
                return fillerLine(lastFiller, guessLanguage(text));
              },
              speak: (line) => {
                if (dead || stopped) return Promise.resolve();
                replyText = line;
                return speak(line).finally(() => {
                  if (replyText === line) replyText = '';
                });
              },
            })
          : null;
        const asked = askJarvis(
          text,
          window.location.pathname + window.location.search,
          interrupted,
          currentAppearance(),
          after,
          // The answer (or the error) waits for the filler line being said.
        ).finally(() => fillers?.stop());
        // While it thinks the mic listens: a call by name cuts the answer off.
        const thought = thinkUntilCut(asked, {
          cancel: cancelJarvis,
          onCut: () => {
            void fillers?.stop();
            stopSpeaking(); // a filler line being said
          },
        });
        thinking = thought.cut;
        epoch++;
        mode = 'idle';
        seg.reset();
        let outcome: Awaited<typeof thought.result>;
        try {
          outcome = await thought.result;
        } finally {
          thinking = null;
          mode = 'busy';
        }
        if (dead) return;
        if ('cut' in outcome) {
          st().setHint(null);
          if (outcome.cut === 'stop') {
            stopped = true;
            break;
          }
          // The name or a skip word (listen), or a request after the name (it is asked next).
          stoppedAsk = text;
          bargedIn = true;
          waitMs = Math.max(optsRef.current.followUpSeconds * 1000, WAKE_WAIT_MS);
          continue;
        }
        const answer = outcome.answer;
        if (answer.noteSaved) {
          toast.success(optsRef.current.noteSavedTitle?.() ?? answer.noteSaved, {
            description: answer.noteSaved,
          });
        }
        if (answer.navigate?.startsWith('/')) navigate?.(answer.navigate);
        if (answer.setLang) optsRef.current.setLang?.(answer.setLang);
        if (answer.setAppearance) applyAppearance(answer.setAppearance);
        if (answer.openUrl?.startsWith('https://')) optsRef.current.openUrl?.(answer.openUrl);
        if (answer.runAction)
          optsRef.current.runAction?.(answer.runAction.sessionId, answer.runAction.command);
        mode = 'idle'; // the mic listens for a call while it speaks
        bargedIn = false;
        await say(answer.text);
        const f = optsRef.current.followUpSeconds * 1000;
        waitMs = answer.kind === 'confirm' ? Math.max(f, CONFIRM_WAIT_MS) : f;
        // Cut off by its name: the user has something to say, whatever the follow-up setting.
        if (bargedIn) waitMs = Math.max(waitMs, WAKE_WAIT_MS);
        if (waitMs <= 0 || stopped) break;
      }
    };

    /**
     * A conversation: started by the wake word, or by a report. A report is said and Jarvis goes back to waiting for
     * its name (no follow-up window): it listens on only when the user called it by name while it spoke.
     */
    const run = async (firstWaitMs: number, report?: { line: string; urls: string[] }) => {
      mode = 'busy';
      conversing = true;
      stopped = false;
      lead = null;
      pendingRequest = null;
      cutRest = null;
      cutSpoken = null;
      reported = null;
      ackDue = false;
      ackLine = null;
      seg.reset();
      st().startConversation(); // a new wake word or report: a fresh card
      try {
        if (report) {
          mode = 'idle'; // the mic hears a call by name while it speaks
          bargedIn = false;
          await say(report.line);
          if (dead) return;
          // Not called by name while it spoke: no reply is expected. The next call by name gets it as context.
          // Muted: the mic is off, so there is nothing to listen for either.
          if (!bargedIn || stopped || st().muted) {
            if (!stopped) lastReport = report;
            return;
          }
          lastReport = null;
          reported = report;
          await conversation(Math.max(optsRef.current.followUpSeconds * 1000, WAKE_WAIT_MS));
        } else {
          // The first ask of this conversation answers the last report, if one was said since the last ask.
          reported = lastReport;
          lastReport = null;
          await ack('wake');
          if (!dead && !stopped) await conversation(firstWaitMs);
        }
      } catch {
        st().setPhase('error');
        await new Promise((r) => setTimeout(r, 2500));
      } finally {
        // Called but nothing asked: the report still waits for the next question.
        if (reported && !stopped && !lastReport) lastReport = reported;
        reported = null;
        mode = 'idle';
        conversing = false;
        lead = null;
        pendingRequest = null;
        cutRest = null;
        if (!dead) st().setPhase(st().muted ? 'muted' : 'idle');
        if (!dead) setTimeout(sayReports, 400); // anything that came in meanwhile
      }
    };

    /** A claim across tabs in flight (`claimReports`): no second one starts meanwhile. */
    let claiming = false;
    /** Reports this tab claimed but could not say yet (Jarvis got busy during the claim): said next time it is free. */
    let claimed: Report[] = [];
    const free = () =>
      !dead &&
      !conversing &&
      !checking &&
      !pausedDecide &&
      !busyTalking() &&
      mode === 'idle' &&
      !lead;
    const sayClaimed = (lineOf: (reports: readonly Report[]) => string) => {
      const mine = claimed;
      claimed = [];
      const line = lineOf(mine).trim();
      if (!line) return;
      const urls = [...new Set(mine.flatMap((r) => (r.url ? [r.url] : [])))].slice(0, 5);
      void run(0, { line, urls });
    };
    /** Says the waiting reports when Jarvis is free and this is the tab that speaks. */
    const sayReports = () => {
      const lineOf = optsRef.current.reportLine;
      if (!lineOf || claiming || !free()) return;
      if (claimed.length) return sayClaimed(lineOf);
      if (!useReportQueue.getState().items.length || !tabElection.isSpeaker()) return;
      const items = useReportQueue.getState().take();
      if (!items.length) return;
      claiming = true;
      void claimReports(items.map((r) => r.key))
        .then((keys) => {
          tabElection.said(keys);
          claimed = [...claimed, ...items.filter((r) => keys.includes(r.key))];
          if (claimed.length && free()) sayClaimed(lineOf);
        })
        .catch(() => undefined)
        .finally(() => {
          claiming = false;
        });
    };
    const leaveElection = tabElection.join();
    const unsubReports = useReportQueue.subscribe(() => sayReports());
    const reportTimer = setInterval(sayReports, REPORT_CHECK_MS);

    let hintTimer: ReturnType<typeof setTimeout> | undefined;
    const flashHint = (h: WakeHint) => {
      st().setHint(h);
      clearTimeout(hintTimer);
      hintTimer = setTimeout(
        () => st().setHint(null),
        h.kind === 'problem' || h.kind === 'playBlocked' ? 8000 : 4000,
      );
    };

    /** Jarvis was cut off by its name: the running conversation hears the next thing you say. */
    const bargeIn = () => {
      if (thinking) return thinking('name');
      st().setHint(null);
      bargedIn = true;
      cutSpoken ??= spokenSoFar() || null;
      // Stops it now; what was left is kept, so "Jarvis, lanjut" can go on with it.
      cutRest = pauseSpeaking() || null;
    };

    /** "Jarvis, tunggu" while it talks: hold it there (the rest waits for "Jarvis, lanjut" or "skip"). */
    const pause = () => {
      // While thinking there is no reply to hold yet (a filler line is not worth pausing).
      if (thinking || !isSpeaking() || pausedRest !== null) return;
      st().setHint(null);
      pausedSpoken = spokenSoFar();
      const rest = pauseSpeaking();
      if (rest) pausedRest = rest;
      else stopped = true;
    };

    /** "Jarvis, stop" while it talks or thinks: drop the reply and end the conversation. */
    const endNow = () => {
      if (thinking) return thinking('stop');
      if (!isSpeaking()) return;
      st().setHint(null);
      stopped = true;
      stopSpeaking();
    };

    /**
     * A call by name heard while Jarvis talks, thinks or is paused; `rest` is what followed the name. The command word
     * in it acts; other words are the next request; the name alone stops Jarvis and listens.
     */
    const onCall = (rest: string, at: number) => {
      if (dead || at !== epoch) return;
      const action = rest ? classifyCommand(rest, lists()) : null;
      const request = rest && !action ? rest : null;
      const decide = pausedDecide;
      if (decide && !busyTalking()) {
        if (action === 'continue') return decide('resume');
        if (action === 'stop') return decide('drop');
        if (action === 'pause') return;
        if (request) pendingRequest = request;
        else if (!rest) lead = []; // the command may still be coming
        if (replyForName('paused', rest)) ackDue = true;
        return decide('wake');
      }
      if (!busyTalking()) return;
      // Over its reply to the name: the microphone is recording the request already.
      if (acking) return;
      epoch++; // a second reading of the same call does nothing
      if (action === 'stop') return endNow();
      if (action === 'pause') return pause();
      if (action === 'continue') return; // it is going on already
      if (request) pendingRequest = request;
      else if (!rest) lead = [];
      if (replyForName(thinking ? 'thinking' : 'talking', rest)) ackDue = true;
      if (thinking) return thinking(request ? 'over' : action === 'skip' ? 'skip' : 'name');
      bargeIn();
      if (action === 'skip') cutRest = null; // skip drops the rest
    };

    /** The speaker model's view of a clip, when the neural voice lock is on (else the server's older lock decides). */
    const voiceOf = (clip: Float32Array) =>
      optsRef.current.neuralLock ? speakerEmbedding(clip) : Promise.resolve(null);

    /**
     * A clip heard while Jarvis talks, thinks or is paused: does it call Jarvis by name? `fromNeural`: the fast model
     * already heard the name, so it acts at once (unless Jarvis's own reply says its name; then the speech model
     * checks it is not the echo). Otherwise the speech model reads the clip, with no voice lock: Jarvis's voice is
     * mixed in and the lock would refuse yours.
     */
    const heardWhileBusy = async (clip: Float32Array, fromNeural: boolean) => {
      const at = epoch;
      if (fromNeural && !matchesName(replyText, coreName(phrase()))) return onCall('', at);
      if (callsInFlight >= MAX_CALLS_IN_FLIGHT) return;
      callsInFlight++;
      try {
        const said = replyText;
        const r = await detectCall(toPcm16Base64(clip));
        if (!r.wake || r.rest === undefined) return;
        if (echoesReply(r.heard ?? '', said || replyText, phrase())) return;
        onCall(r.rest, at);
      } catch (e) {
        flashHint({ kind: 'problem', message: describeError(e) });
      } finally {
        callsInFlight--;
      }
    };

    /** A short phrase heard in idle mode, or while Jarvis talks, thinks or is paused. */
    const check = async (clip: Float32Array, fromNeural = false) => {
      if (busyTalking() || pausedDecide) return heardWhileBusy(clip, fromNeural);
      // Between a cut and the next capture the conversation still owns the microphone.
      if (conversing || lead) return;
      // With the neural wake word on, the name is heard there.
      if (neuralOn && !fromNeural) return;
      if (checking) return;
      checking = true;
      try {
        const r = await detectWake(toPcm16Base64(clip), fromNeural, await voiceOf(clip));
        const hint = hintFor(r);
        if (hint) flashHint(hint);
        if (r.wake && !conversing && !dead) {
          st().setHint(null);
          void run(WAKE_WAIT_MS);
        }
      } catch (e) {
        // Not swallowed any more: a missing model, a missing whisper-cli or a server error shows on the island.
        flashHint({ kind: 'problem', message: describeError(e) });
      } finally {
        checking = false;
      }
    };

    /** Feeds a frame to the neural model, in order; a slow machine drops frames rather than falling behind. */
    const neuralFeed = (nw: NeuralWake, trigger: Trigger, f: Float32Array) => {
      if (neuralBacklog > 12) return;
      neuralBacklog++;
      neuralQueue = neuralQueue
        .then(async () => {
          for (const score of await nw.push(f)) {
            if (trigger.update(score) && mode === 'idle' && !checking && !lead && !dead) {
              // The model heard the name (on the name itself, not what came before).
              const clip = ring.slice(Math.max(0, ring.length - VERIFY_SAMPLES));
              void check(clip, true);
            }
          }
        })
        .catch(() => undefined)
        .finally(() => neuralBacklog--);
    };
    let neuralFrame: ((f: Float32Array) => void) | null = null;

    const onFrame = (f: Float32Array) => {
      if (st().muted) return;
      if (neuralFrame) {
        const keep = new Float32Array(Math.min(RING_SAMPLES, ring.length + f.length));
        keep.set(ring.subarray(Math.max(0, ring.length - (keep.length - f.length))));
        keep.set(f, keep.length - f.length);
        ring = keep;
        if (mode === 'idle') neuralFrame(f);
      }
      const level = rms(f);
      setMicLevel(level); // the glow aura follows your voice
      const ms = (f.length / 16_000) * 1000;

      if (mode === 'capture' && cap) {
        const c = cap;
        const loud = seg.loud(level, false);
        if (!c.started) {
          seg.adaptFloor(level);
          c.waited += ms;
          if (!loud) {
            if (c.waited >= c.waitMs) {
              cap = null;
              c.done(null);
            }
            return;
          }
          c.started = true;
        }
        c.parts.push(f);
        c.ms += ms;
        c.quiet = loud ? 0 : c.quiet + ms;
        if (c.quiet >= COMMAND_END_MS || c.ms >= COMMAND_MAX_MS) {
          cap = null;
          c.done(join(c.parts));
        }
        return;
      }
      // The name was heard and Jarvis is stopping: keep every frame for the command that follows it.
      if (lead) {
        lead.push(f);
        const w = ackWatch;
        if (w) {
          // Your voice: louder than the room, and while Jarvis says its line clearly louder than that line's leak.
          let you = level > seg.floor * 3 + 0.01;
          if (w.saying) {
            w.echo = w.echo < 0 ? level : w.echo * 0.95 + level * 0.05;
            you = you && level > w.echo * 2.2;
          }
          if (you) w.youMs += ms;
        }
        // Never more than a command's worth: if nothing took it, the microphone goes back to listening.
        if (lead.length * ms > COMMAND_MAX_MS) lead = null;
        return;
      }
      if (mode === 'busy') return;

      // idle (or Jarvis speaking, thinking or paused): cut short phrases at silence and check them for the name.
      const heard = seg.push(f, level, ms, busyTalking());
      if (heard) void check(heard.clip);
    };

    if (neural) {
      void createOrtRunner()
        .then((runner) => {
          if (dead) return;
          const nw = new NeuralWake(runner);
          const trigger = new Trigger();
          neuralFrame = (f) => neuralFeed(nw, trigger, f);
          neuralOn = true;
        })
        .catch((e) =>
          // The speech-model path keeps working; say why the fast one is not.
          flashHint({ kind: 'problem', message: describeError(e) }),
        );
    }

    void openMic(onFrame)
      .then((m) => {
        if (dead) m.stop();
        else mic = m;
      })
      .catch(() => st().setPhase('error'));

    return () => {
      dead = true;
      clearInterval(reportTimer);
      unsubReports();
      leaveElection();
      clearTimeout(hintTimer);
      pausedDecide?.('drop');
      stopSpeaking();
      if (cap) cap.done(null);
      mic?.stop();
    };
  }, [active, neural]);
}
