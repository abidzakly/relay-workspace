import {
  describeAppearance,
  type AppearancePatch,
  type ChatStart,
  type CockpitSession,
} from '@relay/shared';
import { Proposals } from './proposals';
import { PendingNavigation } from './navigation';
import { PendingUiEffect } from './uiEffects';
import { OpenPage } from './chatAsks';
import { ConfirmGate, isResetCommand } from './confirm';
import { guessLanguage } from './language';
import type { VoiceStore } from './voiceStore';
import { notesBlock, type JarvisNotes } from './jarvisNotes';

/** The slice of the Cockpit this needs (the real services satisfy it; tests pass fakes). */
export interface JarvisDeps {
  store: VoiceStore;
  chats: {
    start(input: ChatStart, internal?: { relay?: boolean }): Promise<CockpitSession>;
    update(id: string, patch: { title?: string; pinned?: boolean }): Promise<unknown>;
  };
  sessions: {
    list(): Promise<{ id: string }[]>;
    prompt(id: string, text: string): Promise<unknown>;
    replayLog(id: string, ms?: number): Promise<string>;
    kill(id: string): Promise<void>;
    /** Terminal input or a conversation command (`{"type":"interrupt"}` stops the turn, like the STOP button). */
    input(id: string, data: string): Promise<void>;
  };
  log: { warn(o: object, msg: string): void };
  /** What the user taught Jarvis: given to every new chat, and again to the open chat when they change elsewhere. */
  notes?: Pick<JarvisNotes, 'list' | 'version'>;
  /** Poll period and overall wait for one turn; tests shorten them. */
  pollMs?: number;
  timeoutMs?: number;
  /** How long a stopped turn may take to end; tests shorten it. */
  stopGraceMs?: number;
}

export type JarvisReply = {
  kind: 'reply' | 'done' | 'confirm' | 'cancelled' | 'reset';
  text: string;
  /** A Relay page for the tab that heard the user to open (`open_page`). */
  navigate?: string;
  /** A language for the tab that heard the user to switch to (`ui_language`). */
  setLang?: 'id' | 'en';
  /** Appearance settings for the tab to apply (`ui_appearance`). */
  setAppearance?: AppearancePatch;
  /** An https link for the tab to open in a new tab (`chat_action`). */
  openUrl?: string;
  /** A command for the tab to run in a chat's terminal, after the user's yes (`chat_action`). */
  runAction?: { sessionId: string; command: string };
  /** A note Jarvis saved during this ask, for the tab's notice (`note_save`). */
  noteSaved?: string;
};

/** The Cockpit's default fast Claude model, until the user picks another in Settings. */
export const JARVIS_DEFAULT_MODEL = 'claude-sonnet-5-5';
/**
 * Bump when the chat's tools or persona change: a saved chat from an older version is replaced. 1 = Relay's own tools,
 * 2 = plus the write tools, 3 = plus open_page, 4 = plus Cockpit, build, pipeline and MR lifecycle tools,
 * 5 = plus api_routes / relay_api, 6 = plus chat_answer (waiting cards) and the open page, 7 = plus chats_list, 8 = plus ui_language, 9 = plain wording and comment summaries, 10 = plus chat_action, 11 = plus the cut-off hint, 12 = previews as reads, 13 = plus the user's notes and Grill me chats, 14 = plus session_interrupt and the running flag, 15 = plus ui_appearance and the current appearance, 16 = plus background reports and report_quiet.
 */
export const JARVIS_TOOLS_VERSION = 16;

/** The first line of every message to the model: the language the user just spoke. */
export const LANGUAGE_HINT = {
  en: '[reply in English]',
  id: '[reply in Indonesian / jawab dalam Bahasa Indonesia]',
} as const;

/** The user's notes in the chat's first message. */
export const notesIntro = (block: string): string =>
  `[your notes from the user, follow them]\n${block}\n[end of notes]`;
/** The notes again, when they changed outside the chat (Settings). */
export const notesChanged = (block: string | null): string =>
  block
    ? `[the user changed your notes; they now read]\n${block}\n[end of notes]`
    : '[the user removed all your notes]';

/** Tells the model its last answer was cut off, and what the user's next words most likely are. */
/** How long a stopped turn may take to end before the next ask goes ahead anyway (the CLI's own stop is 5 s). */
const STOP_GRACE_MS = 7_000;

/** The user cut in while the model was still working on this request: that turn was stopped, unanswered. */
export const stoppedLine = (asked: string): string =>
  `[you were stopped before answering: "${asked.replace(/"/g, "'")}" — the user cut in while you were working on it, and nothing you were doing for it was kept; their next words most likely replace or correct it]`;

/** An ask the user cut off (`JarvisSession.cancel`): its answer, effects and proposal are dropped. */
class Cancelled extends Error {}

export const cutOffLine = (spoken: string): string =>
  `[you were cut off after: "${spoken.replace(/"/g, "'")}" — the user's next words are most likely a reply to that answer; if they are clearly about something else, drop it and answer the new request]`;

/** What Jarvis just said by itself (a background report), and the pages it was about: the user's words likely answer it. */
export const reportedLine = (r: { line: string; urls: string[] }): string =>
  `[you just told the user by yourself: "${r.line.replace(/"/g, "'")}"${r.urls.length ? ` — about ${r.urls.join(', ')}` : ''}; their next words are most likely about that (read it, answer it, open it, quiet about it) unless they are clearly about something else]`;

/** The tab's current Appearance settings, so the model can toggle one or say what is on. */
export const appearanceLine = (a: AppearancePatch): string =>
  `[appearance: ${describeAppearance(a)}]`;

/** Tells the model the change it proposed did not run: the user gave no clear yes. */
export const droppedLine = (summary: string): string =>
  `[your proposal to ${summary.replace(/"/g, "'")} was cancelled: the user gave no clear yes, so nothing was done. Do not say it ran; propose it again if they still want it]`;

export function persona(phrase: string): string {
  return [
    `You are "${phrase}", the user's voice assistant inside Relay. Your answers are spoken aloud.`,
    'Rules for every answer:',
    '- Reply in the language the user spoke (Indonesian, English, or a mix of both). Each message starts with a `[reply in …]` line naming the language of that sentence: follow it, even when earlier turns were in the other language.',
    '- Keep it short: one to three plain sentences. No markdown, no lists, no code, no emoji, no URLs read out.',
    "- You have Relay's own tools (the relay MCP): merge requests, MR threads, recent branches, board cards, builds, devices and chats. Look things up with them instead of guessing or asking the user to look.",
    '- A name the user says ("Mas Budi") is usually part of a username: pass it as `person` and match loosely.',
    '- You may boot an emulator (emulator_boot) and run a branch on it (branch_run) when asked. Find the exact repo and branch with branches_recent first; if several branches fit, ask which one in one sentence.',
    '- To change something in Relay call its write tool: mr_note, mr_reply, mr_approve, card_set_status (MR comments, approvals, board cards); chat_start, session_prompt, session_interrupt, session_stop (Cockpit chats: "stop" or "stop generating" means session_interrupt, which ends the current turn; session_stop kills the session and is only for "kill" or "force stop"); build_start, build_retry, build_send_qa (builds and QA); pipeline_run, pipeline_retry (CI, ids from pipelines_list); mr_create, mr_merge, mr_close (MR lifecycle). It only proposes the change; Relay asks the user to say yes out loud. Say in one sentence what you proposed, and never say it is done.',
    "- To change Relay's language (interface and AI answers) call ui_language with `id` or `en`. Never use relay_api for that. It switches at once when your answer is spoken: say in a few words that you switched it.",
    '- To change the theme (Wake = light, Dream = dark, Auto = system) or another Appearance setting (landing page, 3D core, ASCII, FPS cap, lightweight mode, sound, haptics, agent bubble) call ui_appearance. It applies at once, no yes needed; never use relay_api for it. The current values come as `[appearance: …]` with each message: use them to toggle or to say what is on.',
    "- When the user asks about the comments on a merge request, call mr_threads (unresolved_only false if they ask about all of them) and summarize them directly in two to four spoken sentences: who commented, their verdict, and the main issues. Don't read the comments out and don't ask first whether to summarize; then offer to go into one point.",
    "- A Cockpit chat can show suggested next steps as buttons: chat_read lists them as `actions`, and chat_action runs one by number or name (opening a page, file or link at once; a reply or a command waits for the user's yes). When Chat mode stopped a change (`blocked` in pending), chat_answer with allow_blocked lets it go ahead after the user's yes. Offer the actions when the user asks what to do next.",
    '- The user\'s notes teach you how they want you to work. Follow them in every answer; they outrank your defaults. When the user says remember, next time, from now on, always or never, or corrects how you did something in a way that should last, call note_save at once (check notes_list first and pass `replaces` to update a note rather than add a near-copy), then add a few words like "Noted, I\'ll use Grill me from now on." to your answer. A one-off correction about this request only is not a note. "What do you remember?" means notes_list; "forget …" means note_forget.',
    '- chat_start can open a chat in Grill me mode (the agent asks the user about open decisions before it plans): use it when the user or a note asks for it.',
    '- Relay itself tells the user when a chat needs them or finishes, a build or pipeline ends, or an MR gets news: the tab says a short line by itself, without you. A message can start with `[you just told the user by yourself: "…" — about <page>]`: the user\'s words then usually answer that report ("read it", "approve it", "open it"); the page names the chat (`/cockpit?session=<id>`) or MR (`/mrs/<repo>/<iid>`) to act on. "Quiet about X", "stop telling me about X" means report_quiet for that one chat or MR (not for everything: the switches for kinds of news are in Settings → Jarvis); "you can tell me about X again" means report_unquiet.',
    '- A message can say `[you were cut off after: "…"]`: the user interrupted your last answer. Treat their words as a reply to it (a yes, a no, a correction, a follow-up) unless they are clearly about something else, then answer the new request instead.',
    '- Talk about outcomes in plain words ("switch Relay to Indonesian"), never methods, routes, API names or field names, both when you propose a change and when something fails. If the user asks why, explain simply.',
    "- To open, show or go to a page of Relay (overview, board, an MR, its review, a repo's pipelines, a chat…) call open_page. It opens in the user's browser tab; find the exact MR or chat first (mrs_list, chats_search). Say in a few words what you opened. Never say you cannot open pages.",
    '- Chats live in workspaces and folders (the Cockpit sidebar). "The chats in Relay Company" or "in X" means a workspace or folder: call chats_list with `workspace`. chats_search also finds a chat by title or folder.',
    '- A Cockpit chat can wait on a card: a plan to approve, questions, or a tool permission. chat_read lists them under `pending`; never say a chat has no plan without reading it. Answer a card with chat_answer. "This chat" or no chat named means the chat in the `[open page]` line, else the only chat that waits; leave `id` out then. Approving keeps the chat\'s model unless the user names the suggested one. For questions, read Q1 with its options in one or two sentences, wait for the answer, then Q2, and so on; call chat_answer once with every answer.',
    '- For anything else in Relay (sprints, meetings, KPI, releases, settings, test bench, anything the tools above do not cover) find the route with api_routes and call relay_api. Reading runs at once; a change only proposes it and Relay asks the user for a yes, so say in one sentence what you proposed. Secrets and tokens are off-limits: say so if asked.',
    '- Do not change files on disk yourself; for code work start or prompt a Cockpit chat.',
    '- After a tool call, answer with the result in one or two sentences: who, what, how many. Say plainly when a tool failed.',
    '- If you cannot do or find something, say so plainly instead of guessing.',
    'The next line is what the user said.',
  ].join('\n');
}

/** What a spoken answer should contain: no markdown, links or code. */
export function toSpoken(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/(\*\*|__|\*|_)(.+?)\1/g, '$2')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

interface Ev {
  k?: string;
  text?: string;
  outcome?: string;
}
const events = (log: string): Ev[] =>
  log.split('\n').flatMap((l) => {
    if (!l.startsWith('{')) return [];
    try {
      return [JSON.parse(l) as Ev];
    } catch {
      return []; // a partial line
    }
  });

export const countTurns = (log: string): number => events(log).filter((e) => e.k === 'turn').length;

/** The assistant text after the last user message of the log. */
export function lastReply(log: string): string {
  const evs = events(log);
  const from = evs.map((e) => e.k).lastIndexOf('user');
  let out = '';
  for (const e of evs.slice(from + 1)) {
    if (e.k === 'text' || e.k === 'text_delta') out += e.text ?? '';
  }
  return out.trim();
}

const LINES = {
  id: {
    resetSummary: 'mulai chat Jarvis dari awal',
    ask: (s: string) => `Mau ${s}? Katakan ya atau tidak.`,
    again: (s: string) => `Ini akan ${s}. Katakan ya sekali lagi untuk memastikan.`,
    unclear: (s: string) => `Maaf, saya tidak menangkap ya atau tidak. Jadi ${s}?`,
    cancelled: 'Baik, dibatalkan.',
    resetDone: 'Siap, kita mulai dari awal. Chat yang lama tetap tersimpan.',
    failed: 'Maaf, saya tidak berhasil mendapat jawaban. Coba lagi sebentar.',
    changeFailed: (summary: string) => `Maaf, ${summary} gagal.`,
  },
  en: {
    resetSummary: 'start a fresh Jarvis chat',
    ask: (s: string) => `Do you want me to ${s}? Say yes or no.`,
    again: (s: string) => `This will ${s}. Say yes again to confirm.`,
    unclear: (s: string) => `Sorry, I didn't catch a yes or no. Should I ${s}?`,
    cancelled: 'Okay, cancelled.',
    resetDone: 'Done, we are starting fresh. The old chat stays searchable.',
    failed: 'Sorry, I did not get an answer. Try again in a moment.',
    changeFailed: (summary: string) => `Sorry, I could not ${summary}.`,
  },
} as const;

/**
 * Jarvis: one persistent Cockpit chat (Claude, read-only `ask` mode, a fast model), plus the spoken confirm gate and
 * the reset command. Asks are serialised; the user's words and the reply stay in the chat, the audio never reaches it.
 */
export class JarvisSession {
  private lang: 'id' | 'en' = 'en';
  private chain: Promise<unknown> = Promise.resolve();
  readonly gate: ConfirmGate;
  /** Changes the model proposed through the write tools; each waits here for the user's yes. */
  readonly proposals = new Proposals();
  /** The page `open_page` asked for, handed to the tab with the answer. */
  readonly navigation = new PendingNavigation();
  /** The UI language `ui_language` asked for, handed to the tab with the answer. */
  readonly effects = new PendingUiEffect();
  /** The page the tab that heard the user has open, for this ask's tools ("this chat"). */
  readonly openPage = new OpenPage();
  /** The Appearance settings of the tab that heard the user, for this ask only. */
  private appearance: AppearancePatch | null = null;
  /** The ask in flight, so `cancel` can stop it; `wake` ends the wait between polls. */
  private turn: { cancelled: boolean; wake: () => void } | null = null;
  /** The request the user cut in on before it was answered, for this ask only. */
  private stoppedAsk: string | null = null;
  /** The background report the user's words follow up on, for this ask only. */
  private reported: { line: string; urls: string[] } | null = null;
  /** What had been said of the last reply when the user cut in, for this ask only. */
  private cutOff: string | null = null;
  /** The notes version the chat last saw; null = not known yet (a restart): the notes go with the next message. */
  private seenNotes: number | null = null;
  /** What a completed gate action was: a reset starts over, anything else is a result to say. */
  private gateKind: 'reset' | 'done' = 'reset';

  constructor(private readonly d: JarvisDeps) {
    this.gate = new ConfirmGate({
      double: () => d.store.getSettings().doubleConfirm,
      ask: (s) => LINES[this.lang].ask(s),
      askAgain: (s) => LINES[this.lang].again(s),
      unclear: (s) => LINES[this.lang].unclear(s),
      cancelled: () => LINES[this.lang].cancelled,
    });
  }

  /** Handle one spoken request. */
  ask(
    text: string,
    page?: string,
    cutOffAfter?: string,
    appearance?: AppearancePatch,
    stoppedAsk?: string,
    reported?: { line: string; urls: string[] },
  ): Promise<JarvisReply> {
    const run = this.chain.then(async (): Promise<JarvisReply> => {
      const turn = { cancelled: false, wake: () => undefined as void };
      this.turn = turn;
      this.navigation.clear(); // a page from an earlier ask never carries over
      this.effects.clear();
      this.openPage.set(page);
      this.cutOff = cutOffAfter?.trim() ? cutOffAfter.trim().slice(-600) : null;
      this.appearance = appearance ?? null;
      this.stoppedAsk = stoppedAsk?.trim() ? stoppedAsk.trim().slice(0, 600) : null;
      this.reported = reported?.line.trim()
        ? { line: reported.line.trim().slice(0, 600), urls: reported.urls.slice(0, 5) }
        : null;
      let r: JarvisReply;
      try {
        r = await this.handle(text, turn);
      } catch (e) {
        if (!(e instanceof Cancelled)) throw e;
        // Cut off: nothing of this ask reaches the tab, and no change waits for a yes.
        this.proposals.clear();
        this.navigation.clear();
        this.effects.clear();
        return { kind: 'cancelled', text: '' };
      } finally {
        if (this.turn === turn) this.turn = null;
      }
      const navigate = this.navigation.take();
      const setLang = this.effects.takeLang();
      const setAppearance = this.effects.takeAppearance();
      const openUrl = this.effects.takeUrl();
      const runAction = this.effects.takeRun();
      const noteSaved = this.effects.takeNoteSaved();
      return {
        ...r,
        ...(navigate ? { navigate } : {}),
        ...(setLang ? { setLang } : {}),
        ...(setAppearance ? { setAppearance } : {}),
        ...(openUrl ? { openUrl } : {}),
        ...(runAction ? { runAction } : {}),
        ...(noteSaved ? { noteSaved } : {}),
      };
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  /**
   * The user cut in while Jarvis was still thinking: the chat's turn is interrupted (the STOP button) and the ask
   * answers `cancelled` once that turn has ended, so the next ask starts clean. False when nothing was running.
   */
  cancel(): boolean {
    const t = this.turn;
    if (!t || t.cancelled) return false;
    t.cancelled = true;
    t.wake();
    return true;
  }

  private async handle(
    text: string,
    turn: { cancelled: boolean; wake: () => void },
  ): Promise<JarvisReply> {
    // A bare "ya" / "yes" answers in the language of the question it answers.
    if (!this.gate.waiting) this.lang = guessLanguage(text);
    // A pending confirmation hears yes / no first.
    const g = await this.gate.hear(text);
    if (g.kind === 'say')
      return {
        kind: g.text === LINES[this.lang].cancelled ? 'cancelled' : 'confirm',
        text: g.text,
      };
    if (g.kind === 'done') return { kind: this.gateKind, text: g.text };
    // Neither yes nor no: a new request, in its own language. The model hears that nothing ran.
    if (g.kind === 'dropped') this.lang = guessLanguage(text);
    const dropped = g.kind === 'dropped' ? [droppedLine(g.summary)] : [];
    if (isResetCommand(text) && text.trim().split(/\s+/).length <= 6) {
      const l = LINES[this.lang];
      this.gateKind = 'reset';
      return {
        kind: 'confirm',
        text: this.gate.propose({
          summary: l.resetSummary,
          run: async () => {
            await this.reset();
            return LINES[this.lang].resetDone;
          },
        }),
      };
    }
    const answer = await this.converse(text, dropped, turn);
    // A write tool only parks its change: the model's own words are dropped and the gate asks the user instead.
    const proposal = this.proposals.take();
    if (proposal) {
      this.gateKind = 'done';
      return {
        kind: 'confirm',
        text: this.gate.propose({
          summary: proposal.summary[this.lang],
          run: () =>
            proposal.run(this.lang).catch((e: unknown) => {
              // The raw error stays in the log; the user hears what failed, in plain words.
              this.d.log.warn({ err: e }, 'jarvis change failed');
              return LINES[this.lang].changeFailed(proposal.summary[this.lang]);
            }),
          ...(proposal.double ? { double: true } : {}),
          ...(proposal.stops ? { stops: true } : {}),
        }),
      };
    }
    return { kind: 'reply', text: answer };
  }

  /** The chat Jarvis lives in: the saved one while it still exists, else a new one. */
  async ensure(): Promise<{ id: string; fresh: boolean }> {
    const saved = this.d.store.getJarvisSessionId();
    if (saved && this.d.store.getJarvisToolsVersion() === JARVIS_TOOLS_VERSION) {
      if ((await this.d.sessions.list()).some((s) => s.id === saved))
        return { id: saved, fresh: false };
    } else if (saved) {
      await this.reset(); // started before the Relay tools existed: it cannot use them
    }
    const model = this.d.store.getSettings().model || JARVIS_DEFAULT_MODEL;
    const s = await this.d.chats.start({ kind: 'claude', model, mode: 'ask' }, { relay: true });
    this.d.store.setJarvisSessionId(s.id);
    this.d.store.setJarvisToolsVersion(JARVIS_TOOLS_VERSION);
    await this.d.chats.update(s.id, { title: 'Jarvis', pinned: true }).catch(() => undefined);
    return { id: s.id, fresh: true };
  }

  /** A fresh chat on the next request. The old one stays in the Cockpit (and in chat search). */
  async reset(): Promise<void> {
    const id = this.d.store.getJarvisSessionId();
    this.d.store.setJarvisSessionId(undefined);
    if (id) {
      await this.d.chats.update(id, { pinned: false }).catch(() => undefined);
      await this.d.sessions.kill(id).catch(() => undefined);
    }
  }

  private async converse(
    text: string,
    notesForModel: string[],
    turn: { cancelled: boolean; wake: () => void },
  ): Promise<string> {
    this.proposals.clear(); // a proposal from an earlier ask never carries over
    const { id, fresh } = await this.ensure();
    const before = countTurns(await this.d.sessions.replayLog(id, 900));
    if (turn.cancelled) throw new Cancelled(); // cut off before the model heard it
    const phrase = this.d.store.getSettings().wakePhrase;
    const page = this.openPage.get();
    // The language of this very sentence: without it the model drifts to the language of the chat so far.
    const lines = [
      LANGUAGE_HINT[guessLanguage(text)],
      ...(page ? [`[open page: ${page}]`] : []),
      ...(this.appearance ? [appearanceLine(this.appearance)] : []),
      ...(this.stoppedAsk ? [stoppedLine(this.stoppedAsk)] : []),
      ...(this.reported ? [reportedLine(this.reported)] : []),
      ...(this.cutOff ? [cutOffLine(this.cutOff)] : []),
      ...notesForModel,
    ];
    const first = fresh || before === 0;
    const notes = this.d.notes;
    if (notes) {
      const block = notesBlock(notes.list());
      if (first) {
        if (block) lines.push(notesIntro(block));
      } else if (this.seenNotes !== notes.version()) {
        lines.push(notesChanged(block));
      }
    }
    const said = `${lines.join('\n')}\n${text}`;
    await this.d.sessions.prompt(id, first ? `${persona(phrase)}\n${said}` : said);
    // From here the chat knows the notes, and the ones it saves itself during this turn.
    const seen = () => {
      if (notes) this.seenNotes = notes.version();
    };
    const poll = this.d.pollMs ?? 800;
    let until = Date.now() + (this.d.timeoutMs ?? 240_000);
    let stopping = false;
    while (Date.now() < until) {
      await new Promise<void>((r) => {
        const timer = setTimeout(r, poll);
        turn.wake = () => {
          clearTimeout(timer);
          r();
        };
      });
      turn.wake = () => undefined;
      if (turn.cancelled && !stopping) {
        // Stop the turn, then wait for it to end: its late reply must not pass for the next ask's answer.
        stopping = true;
        await this.d.sessions
          .input(id, JSON.stringify({ type: 'interrupt' }))
          .catch((e: unknown) => this.d.log.warn({ id, err: e }, 'jarvis: interrupt failed'));
        until = Math.min(until, Date.now() + (this.d.stopGraceMs ?? STOP_GRACE_MS));
      }
      const log = await this.d.sessions.replayLog(id, 900);
      if (countTurns(log) > before) {
        seen();
        if (stopping) throw new Cancelled();
        return toSpoken(lastReply(log)) || LINES[this.lang].failed;
      }
    }
    if (stopping) {
      seen();
      this.d.log.warn({ id }, 'jarvis: the stopped turn did not end in time');
      throw new Cancelled();
    }
    this.d.log.warn({ id }, 'jarvis: no answer in time');
    return LINES[this.lang].failed;
  }
}
