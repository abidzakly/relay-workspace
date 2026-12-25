import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import {
  APPEARANCE_CHOICES,
  APPEARANCE_KEYS,
  parseAppearance,
  type AppearancePatch,
  RELAY_ACTION_TOOLS,
  RELAY_READ_TOOLS,
  RELAY_WRITE_TOOLS,
  isRiskyCommand,
  isVoicePath,
  parseRelayActions,
  type ConversationCommand,
  type RelayToolName,
  withGrill,
} from '@relay/shared';
import type { Proposal } from './voice/proposals';
import type { JarvisNotes } from './voice/jarvisNotes';
import type { JarvisQuiets } from './voice/jarvisQuiets';
import type { AskEvent } from './cockpit/staleAsks';
import {
  ANSWER_ACTIONS,
  actionFits,
  answerCommand,
  mapAnswers,
  pendingAsks,
  sessionFromPage,
  spokenAsk,
  type AnswerAction,
} from './voice/chatAsks';
import {
  byTitle,
  chatRows,
  folderNames,
  inFolder,
  newestFirst,
  type ChatRow,
} from './voice/chatList';
import { ActionError } from './actionError';
import { chatState, pickAction, spokenAction } from './voice/chatActions';
import { isDelete, isPreviewRead, redact, refusal, type ApiMethod } from './voice/apiPolicy';

/**
 * Relay's own tools for the voice assistant's chat. Each tool is a thin reader or doer over Relay's own HTTP API (the
 * same routes the web app uses, called in-process), trimmed to what can be said in a sentence or two. The actions
 * (emulator, branch run, open a page) change no data; every write tool only proposes its change, which runs after the
 * user's spoken yes.
 */
export interface RelayApi {
  get(path: string): Promise<unknown>;
  post(path: string, body?: unknown, method?: 'POST' | 'PATCH'): Promise<unknown>;
  /** Any method, for `relay_api` (its policy is checked before). */
  request?(method: ApiMethod, path: string, body?: unknown): Promise<unknown>;
}

export interface RelayToolsDeps {
  api: RelayApi;
  /** Throws unless the token belongs to a session that has Relay's tools. */
  authorize: (token: string | undefined) => Promise<void>;
  /** The event log of a Cockpit chat (JSON lines). */
  readChatLog: (id: string) => Promise<string>;
  /** Where a write tool parks its change until the user says yes. */
  proposals: { set(p: Proposal): void };
  /** Where `open_page` leaves the page for the tab that heard the user. */
  navigation?: { set(path: string): void };
  /** Where `ui_language` leaves the language for the tab that heard the user. */
  effects?: {
    setLang(lang: 'id' | 'en'): void;
    /** `ui_appearance`: Appearance settings for that tab to apply. */
    setAppearance?(patch: AppearancePatch): void;
    setUrl(url: string): void;
    setRun(run: { sessionId: string; command: string }): void;
    setNoteSaved?(text: string): void;
  };
  /** What the user taught Jarvis (`notes_list`, `note_save`, `note_forget`); saved at once, no yes needed. */
  notes?: Pick<JarvisNotes, 'list' | 'save' | 'remove'>;
  /** The chats and MRs Jarvis's background reports keep quiet about (`report_quiet`); set at once, no yes needed. */
  quiets?: Pick<JarvisQuiets, 'list' | 'add' | 'remove'>;
  /** The page that tab has open, for `chat_answer`'s "this chat". */
  openPage?: { get(): string | null };
  /** Jarvis's own chat, never a target of `chat_answer`. */
  selfChatId?: () => string | undefined;
  /** Answers to a question card wait for a yes (voice setting `confirmAnswers`); off = sent at once. */
  confirmAnswers?: () => boolean;
  /** Every `/api/*` route of the dashboard, for `api_routes`. */
  routes?: () => readonly { method: string; url: string }[];
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** How long `emulator_boot` waits for the emulator to appear. */
  bootWaitMs?: number;
}

type Obj = Record<string, unknown>;
/** A summary that names an HTTP method or a route instead of what happens. */
const TECHNICAL = /\/api\b|^\s*(GET|POST|PUT|PATCH|DELETE)\b|\b(PATCH|PUT)\s+\//i;
const o = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(o) : []);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);
const clip = (s: unknown, n: number): string => {
  const t = typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '';
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
/** A date in the user's own time zone (the server runs on their Mac), not UTC. */
const day = (ms: number): string => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const q = (params: Record<string, string | undefined>): string => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') u.set(k, v);
  const s = u.toString();
  return s ? `?${s}` : '';
};
const has = (hay: unknown, needle: string): boolean =>
  typeof hay === 'string' && hay.toLowerCase().includes(needle.toLowerCase());
const limitOf = (v: unknown, def: number, max: number): number =>
  Math.max(1, Math.min(max, Math.floor(num(v) ?? def)));

const TOOLS: Tool[] = [
  {
    name: 'mrs_list',
    description:
      'The user\'s merge requests (the MR Inbox): state, pipeline, who approved or commented, unread and unresolved counts. Use it for "did <reviewer> comment on my MR?". `person` matches the author or a reviewer\'s username, part of it is enough.',
    inputSchema: {
      type: 'object',
      properties: {
        state: {
          type: 'string',
          enum: ['open', 'merged', 'closed', 'all'],
          description: 'Default open.',
        },
        repo: { type: 'string', description: 'A repo id; omit for all repos.' },
        mine: { type: 'boolean', description: "Only the user's MRs (default true)." },
        person: { type: 'string', description: 'Author or reviewer name to look for.' },
        limit: { type: 'number', description: 'Default 12, at most 30.' },
      },
    },
  },
  {
    name: 'mr_threads',
    description:
      "One merge request's comments and review threads (who said what, resolved or not) with its pipeline and approvals. Plain comments are included, in full. When the user asks about the comments, summarize them yourself in two to four spoken sentences (who, their verdict, the main issues) instead of reading them out, then offer to go into a point. Get repo and iid from mrs_list.",
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string' },
        iid: { type: 'number' },
        unresolved_only: { type: 'boolean', description: 'Default true.' },
        person: { type: 'string', description: 'Only threads this person wrote in.' },
        limit: { type: 'number', description: 'Default 8, at most 20.' },
      },
      required: ['repo', 'iid'],
    },
  },
  {
    name: 'branches_recent',
    description:
      'Branches pushed in the last days, newest first, with their MR and board card. Use it to find "the notification branch from yesterday". `query` matches the branch name, the last commit subject and the card title.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: 'A repo id; omit to look in every repo.' },
        days: { type: 'number', description: 'How far back (default 7).' },
        query: { type: 'string' },
        mine: { type: 'boolean', description: 'Only branches with my commits (default true).' },
        limit: { type: 'number', description: 'Default 10, at most 25.' },
      },
    },
  },
  {
    name: 'cards_search',
    description: 'Board cards (Notion), newest edit first: title, status, assignees and branch.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Part of the title, status or branch.' },
        status: { type: 'string' },
        mine: { type: 'boolean', description: 'Only cards assigned to me (default true).' },
        limit: { type: 'number', description: 'Default 10, at most 25.' },
      },
    },
  },
  {
    name: 'builds_list',
    description: 'Recent build and release jobs, newest first, and which one is running.',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number', description: 'Default 6, at most 15.' } },
    },
  },
  {
    name: 'devices_list',
    description: 'Phones and emulators that are running now, and the emulators that can be booted.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'chats_search',
    description:
      'Find Cockpit chats by what was said in them (yours and the agents\'), by title, or by the workspace or folder they are in ("Relay Company" finds relay-company). Returns chat ids with a snippet or the folder, and `running` (generating right now).',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        limit: { type: 'number', description: 'Default 6.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'chats_list',
    description:
      'The Cockpit chats, newest first, optionally only those of one workspace or folder (`workspace`, loose: "Relay Company" = relay-company). Marks chats that wait on a plan, questions or a permission.',
    inputSchema: {
      type: 'object',
      properties: {
        workspace: { type: 'string' },
        limit: { type: 'number', description: 'Default 10, at most 30.' },
      },
    },
  },
  {
    name: 'chat_read',
    description:
      'The last messages of one Cockpit chat (id from chats_search), and `running`: whether it is generating right now.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        last: { type: 'number', description: 'Default 8, at most 20.' },
      },
      required: ['id'],
    },
  },
  {
    name: 'mr_note',
    description:
      'Propose a new comment on a merge request. Nothing is posted: Relay asks the user to say yes out loud and posts it only then. After calling this, tell the user in one short sentence what you proposed and stop.',
    inputSchema: {
      type: 'object',
      properties: { repo: { type: 'string' }, iid: { type: 'number' }, body: { type: 'string' } },
      required: ['repo', 'iid', 'body'],
    },
  },
  {
    name: 'mr_reply',
    description:
      'Propose a reply in one comment thread of a merge request (thread id from mr_threads). Posted only after the user says yes out loud.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string' },
        iid: { type: 'number' },
        thread: { type: 'string', description: 'The thread id from mr_threads.' },
        body: { type: 'string' },
      },
      required: ['repo', 'iid', 'thread', 'body'],
    },
  },
  {
    name: 'mr_approve',
    description:
      'Propose approving a merge request (or taking the approval back with approved=false). Done only after the user says yes out loud.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string' },
        iid: { type: 'number' },
        approved: { type: 'boolean', description: 'Default true.' },
      },
      required: ['repo', 'iid'],
    },
  },
  {
    name: 'card_set_status',
    description:
      'Propose moving a board card to another status (card id from cards_search). Done only after the user says yes out loud. Some statuses (Hold, Blocked…) need a reason: ask the user why out loud first and pass it as `reason`.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        status: { type: 'string' },
        reason: {
          type: 'string',
          description:
            "Why the card moves, in the user's words. Required for statuses that need a reason (Hold, Blocked…); posted as a comment on the Notion card.",
        },
      },
      required: ['id', 'status'],
    },
  },
  {
    name: 'open_page',
    description:
      'Open a page of Relay in the browser tab that heard the user. Call it only when the user asks to open, show or go to something. `path` is one of: /overview, /, /notifications, /board, /mrs, /reviews, /branches, /cockpit, /sync, /release, /builds, /pipelines, /promote, /kpi, /sprints, /meetings, /reader, /settings, /audit; or /mrs/<repo>/<iid> (an MR), /review/<repo>/mr/<iid> (its code review), /branches/<repo>, /pipelines/<repo>, /promote/<repo>, /test-bench/<repo>, /mr-create/<repo>, /cockpit?session=<chat id> (a chat, id from chats_search), /settings#<section>. Find the exact repo and MR number with mrs_list first. The page opens when your answer is spoken: say in a few words what you opened.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
  },
  {
    name: 'ui_language',
    description:
      "Switch Relay's language, the interface and the AI answers, in the browser tab that heard the user. `lang`: 'id' for Indonesian, 'en' for English. Use it whenever the user asks to change Relay's language; never relay_api. It switches when your answer is spoken: say in a few words that you switched it.",
    inputSchema: {
      type: 'object',
      properties: { lang: { type: 'string', enum: ['id', 'en'] } },
      required: ['lang'],
    },
  },
  {
    name: 'ui_appearance',
    description:
      'Change the browser\'s Appearance settings in the tab that heard the user, at once (no yes needed). Pass only the settings to change. `theme`: Wake = light, Dream = dark, Auto = system ("light mode", "dark mode"). `homeMode`: the landing page (scene = 3D workspace, classic = sidebar). `mode3d`: the 3D core\'s look (S, A, B). `scope`: core progress (cycle or all). `ascii` and `asciiTone`: the ASCII effect. `fpsCap`: 0 (no cap), 30 or 60. `lightweight`: no animation, blur or 3D. `soundOn`, `hapticsOn`: reward sounds and vibration. `agentBubble`: the floating agent bubble. The current values come with each message as `[appearance: …]`: use them to toggle ("switch the theme") or to answer what is on. Never use relay_api for these. It changes when your answer is spoken: say in a few words what you changed.',
    inputSchema: {
      type: 'object',
      properties: Object.fromEntries(
        APPEARANCE_KEYS.map((k) => {
          const values = APPEARANCE_CHOICES[k] as readonly (string | number | boolean)[];
          return [k, { type: typeof values[0], enum: [...values] }];
        }),
      ),
    },
  },
  {
    name: 'notes_list',
    description:
      "The user's notes for you: what they asked you to remember and how they want you to work, each with its id. Check them before note_save (to update a note instead of adding a near-copy) and when the user asks what you remember.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'note_save',
    description:
      'Save a note at once (no yes needed): something the user asked you to remember ("remember…", "next time…", "always…", "never…"; source \'said\') or a lasting preference behind a correction they gave you (source \'correction\'). `text`: one short, self-contained sentence in English, written as an instruction to yourself ("Start new Cockpit chats in Grill me mode."). `replaces`: the id of the note this one updates (from notes_list). Then follow it from now on, and say in a few words that you noted it.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        source: { type: 'string', enum: ['said', 'correction'] },
        replaces: { type: 'string' },
      },
      required: ['text'],
    },
  },
  {
    name: 'note_forget',
    description:
      'Delete one of your notes at once when the user asks you to forget it. Pass its `id` from notes_list, or `text` (words of the note) to match it.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, text: { type: 'string' } },
    },
  },
  {
    name: 'report_quiet',
    description:
      'You tell the user by yourself when a chat needs them or finishes, a build or pipeline ends, an MR is approved or commented on, and so on. This keeps those reports quiet about ONE chat or merge request at once (no yes needed): "quiet about the login chat", "stop telling me about MR 42". It lasts until the user lifts it, the MR is merged, or a day passes; the toast and the push still come. `kind` chat: `id` from chats_search. `kind` mr: `repo` and `iid` from mrs_list. `label`: what the user calls it (the chat title, or the MR title). Then say in a few words that you will keep quiet about it.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['chat', 'mr'] },
        id: { type: 'string' },
        repo: { type: 'string' },
        iid: { type: 'number' },
        label: { type: 'string' },
        hours: { type: 'number', description: 'Shorter than a day when the user says so.' },
      },
      required: ['kind', 'label'],
    },
  },
  {
    name: 'report_unquiet',
    description:
      'Lift a quiet at once: "you can tell me about the login chat again". Pass `key` from report_quiets_list, or `label` (words of it) to match it.',
    inputSchema: {
      type: 'object',
      properties: { key: { type: 'string' }, label: { type: 'string' } },
    },
  },
  {
    name: 'report_quiets_list',
    description:
      'The chats and merge requests your background reports keep quiet about right now, each with its key and when it ends.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'pipelines_list',
    description:
      'Recent CI pipelines of a repo (newest first), optionally of one branch or tag (`ref`). Gives the pipeline id that pipeline_retry needs.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string' },
        ref: { type: 'string' },
        limit: { type: 'number', description: 'Default 6, at most 20.' },
      },
      required: ['repo'],
    },
  },
  {
    name: 'chat_start',
    description:
      'Propose starting a new Cockpit agent chat with a first message (the work to do). `mode`: plan (default, brings a plan first), grill (Grill me: asks the user about open decisions before it plans), acceptEdits (acts directly), ask (only answers). Started only after the user says yes out loud.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        mode: { type: 'string', enum: ['plan', 'grill', 'acceptEdits', 'ask'] },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'session_prompt',
    description:
      'Propose sending a message to an existing Cockpit session or chat (id from chats_search). Sent only after the user says yes out loud.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, text: { type: 'string' } },
      required: ['id', 'text'],
    },
  },
  {
    name: 'chat_answer',
    description:
      "Answer a card a Cockpit chat is waiting on (see `pending` in chat_read). Plan: approve (keeps the chat's current model; model 'exec' only when the user names the card's suggested model), reject, revise (message = what to change), discuss (message = what to talk over), split (approve and run it in a new session). Permission: allow or deny. Question: action 'answer' with `answers` = { question text or number: chosen label, several labels joined by \", \" when multiSelect, or the user's own words }; collect every question first, one by one, then call once. `id` may be left out: Relay then uses the chat open in the user's tab, else the only chat with a waiting card. Action 'allow_blocked': the `blocked` entry in `pending` (Chat mode stopped a change): switch the chat to Allow everything and tell it to go ahead. Plans, permissions and allow_blocked wait for the user's spoken yes.",
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Chat id; omit for the open or only waiting chat.' },
        askId: { type: 'string', description: 'Which card, when the chat has several.' },
        action: {
          type: 'string',
          enum: [
            'approve',
            'reject',
            'revise',
            'discuss',
            'split',
            'allow',
            'deny',
            'answer',
            'allow_blocked',
          ],
        },
        message: { type: 'string' },
        model: { type: 'string', enum: ['keep', 'exec'] },
        answers: { type: 'object', additionalProperties: { type: 'string' } },
      },
      required: ['action'],
    },
  },
  {
    name: 'chat_action',
    description:
      "Run one of the suggested actions (buttons) a chat shows, see `actions` in chat_read. `n` is its number, or `label` part of its name; `id` may be left out (the chat open in the tab, else the only chat with actions). Opening a page, file or link happens at once; sending a reply or running a command waits for the user's spoken yes (a risky command asks twice). Say in a few plain words what you did or proposed.",
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Chat id; omit for the open chat.' },
        n: { type: 'number' },
        label: { type: 'string' },
      },
    },
  },
  {
    name: 'session_interrupt',
    description:
      'Propose stopping what a Cockpit chat is doing now (like its STOP button): the current turn ends, the chat stays and carries on with the next message. Use this for "stop", "stop generating", "hentikan". `id` from chats_search; omit for the chat open in the user\'s tab. One spoken yes.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } } },
  },
  {
    name: 'session_stop',
    description:
      'Propose killing a Cockpit session or chat (force stop: its process ends; id from chats_search). Only when the user says kill or force stop; for "stop" use session_interrupt. The user must say yes twice.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'build_start',
    description:
      'Propose starting an app build of a repo: mode staging (default) or prod, optional flavor. Started only after the user says yes out loud.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string' },
        mode: { type: 'string', enum: ['staging', 'prod'] },
        flavor: { type: 'string' },
      },
      required: ['repo'],
    },
  },
  {
    name: 'build_retry',
    description:
      'Propose running a failed build again (build id from builds_list). Done only after the user says yes out loud.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'build_send_qa',
    description:
      'Propose uploading a finished build to Drive for QA (build id from builds_list). Done only after the user says yes out loud.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'pipeline_run',
    description:
      'Propose running a new CI pipeline of a repo on a branch or tag (`ref`). Started only after the user says yes out loud.',
    inputSchema: {
      type: 'object',
      properties: { repo: { type: 'string' }, ref: { type: 'string' } },
      required: ['repo', 'ref'],
    },
  },
  {
    name: 'pipeline_retry',
    description:
      'Propose retrying the failed jobs of a pipeline (id from pipelines_list). Done only after the user says yes out loud.',
    inputSchema: {
      type: 'object',
      properties: { repo: { type: 'string' }, id: { type: 'number' } },
      required: ['repo', 'id'],
    },
  },
  {
    name: 'mr_create',
    description:
      'Propose opening a merge request from a branch (exact repo and branch from branches_recent). If Relay answers that the review or the device test was skipped, ask the user why out loud and pass it as skipReviewReason / skipTestReason. Done only after the user says yes out loud.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string' },
        branch: { type: 'string' },
        skipReviewReason: { type: 'string' },
        skipTestReason: { type: 'string' },
      },
      required: ['repo', 'branch'],
    },
  },
  {
    name: 'mr_merge',
    description: 'Propose merging a merge request. Done only after the user says yes out loud.',
    inputSchema: {
      type: 'object',
      properties: { repo: { type: 'string' }, iid: { type: 'number' } },
      required: ['repo', 'iid'],
    },
  },
  {
    name: 'mr_close',
    description: 'Propose closing a merge request without merging it. The user must say yes twice.',
    inputSchema: {
      type: 'object',
      properties: { repo: { type: 'string' }, iid: { type: 'number' } },
      required: ['repo', 'iid'],
    },
  },
  {
    name: 'api_routes',
    description:
      "Find Relay API routes for anything no other tool covers. `search`: words to match in the path (e.g. 'sprint', 'meeting', 'card comment'). Returns method + path; :params are placeholders. Then call relay_api.",
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string' },
        limit: { type: 'number', description: 'Default 30, at most 80.' },
      },
    },
  },
  {
    name: 'relay_api',
    description:
      "Call any Relay API route found with api_routes, for what no other tool covers. GET runs at once and returns the data, and so does a POST to a route ending in /preview (it only checks a change and returns its confirmToken; pass that token in the change call). Other POST, PUT, PATCH and DELETE only propose the call: Relay asks the user to say yes out loud (deleting always asks twice) and runs it then. summary_en and summary_id are required: say what it will do for the user, as the end of 'Do you want me to …' / 'Mau …', in a few plain words about the outcome (like switch the AI language to Indonesian). Never a method, a path or a field name; without them the call is refused. The body is JSON as the web app sends it; if you are unsure of its fields, GET the matching resource first to see its shape. Routes with secrets or tokens are refused.",
    inputSchema: {
      type: 'object',
      properties: {
        method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
        path: {
          type: 'string',
          description: 'The full path with params filled in and any ?query.',
        },
        body: { type: 'object' },
        summary_en: { type: 'string' },
        summary_id: { type: 'string' },
      },
      required: ['method', 'path'],
    },
  },
  {
    name: 'emulator_boot',
    description:
      'Boot an Android emulator if none is running (it waits up to about a minute). Safe: it only starts the emulator. `name` picks one by name; omit it for the first.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } } },
  },
  {
    name: 'branch_run',
    description:
      'Put a branch on this Mac (fetching it when needed) and run the app from it on a device, booting the emulator first when none is running. Needs the exact repo and branch name (find them with branches_recent). It starts the run and returns; the app takes a few minutes to build.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string' },
        branch: { type: 'string' },
        device: {
          type: 'string',
          description: 'A running device or emulator name; omit for the first running one.',
        },
      },
      required: ['repo', 'branch'],
    },
  },
];

export class RelayAgentTools {
  constructor(private readonly d: RelayToolsDeps) {}

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  async list(token: string | undefined): Promise<{ tools: Tool[] }> {
    await this.d.authorize(token);
    return { tools: TOOLS };
  }

  async call(token: string | undefined, name: string, args: Obj): Promise<CallToolResult> {
    await this.d.authorize(token);
    const known = [
      ...RELAY_READ_TOOLS,
      ...RELAY_ACTION_TOOLS,
      ...RELAY_WRITE_TOOLS,
    ] as readonly string[];
    if (!known.includes(name)) throw new ActionError(404, 'unknown_tool', `No tool named ${name}.`);
    try {
      const out = await this.run(name as RelayToolName, args);
      return { content: [{ type: 'text', text: JSON.stringify(out) }] };
    } catch (e) {
      return { content: [{ type: 'text', text: (e as Error).message }], isError: true };
    }
  }

  private run(name: RelayToolName, a: Obj): Promise<unknown> {
    switch (name) {
      case 'mrs_list':
        return this.mrsList(a);
      case 'mr_threads':
        return this.mrThreads(a);
      case 'branches_recent':
        return this.branchesRecent(a);
      case 'cards_search':
        return this.cardsSearch(a);
      case 'builds_list':
        return this.buildsList(a);
      case 'devices_list':
        return this.devicesList();
      case 'chats_search':
        return this.chatsSearch(a);
      case 'chats_list':
        return this.chatsList(a);
      case 'chat_read':
        return this.chatRead(a);
      case 'emulator_boot':
        return this.emulatorBoot(a);
      case 'branch_run':
        return this.branchRun(a);
      case 'open_page':
        return this.openPage(a);
      case 'ui_language':
        return this.uiLanguage(a);
      case 'ui_appearance':
        return this.uiAppearance(a);
      case 'notes_list':
        return this.notesList();
      case 'note_save':
        return this.noteSave(a);
      case 'note_forget':
        return this.noteForget(a);
      case 'report_quiet':
        return this.reportQuiet(a);
      case 'report_unquiet':
        return this.reportUnquiet(a);
      case 'report_quiets_list':
        return this.reportQuietsList();
      case 'mr_note':
        return this.mrNote(a);
      case 'mr_reply':
        return this.mrReply(a);
      case 'mr_approve':
        return this.mrApprove(a);
      case 'card_set_status':
        return this.cardSetStatus(a);
      case 'pipelines_list':
        return this.pipelinesList(a);
      case 'chat_start':
        return this.chatStart(a);
      case 'session_prompt':
        return this.sessionPrompt(a);
      case 'chat_answer':
        return this.chatAnswer(a);
      case 'chat_action':
        return this.chatAction(a);
      case 'session_interrupt':
        return this.sessionInterrupt(a);
      case 'session_stop':
        return this.sessionStop(a);
      case 'build_start':
        return this.buildStart(a);
      case 'build_retry':
        return this.buildRetry(a);
      case 'build_send_qa':
        return this.buildSendQa(a);
      case 'pipeline_run':
        return this.pipelineRun(a);
      case 'pipeline_retry':
        return this.pipelineRetry(a);
      case 'mr_create':
        return this.mrCreate(a);
      case 'mr_merge':
        return this.mrMerge(a);
      case 'mr_close':
        return this.mrClose(a);
      case 'api_routes':
        return this.apiRoutes(a);
      case 'relay_api':
        return this.relayApi(a);
    }
  }

  // ───────────── reads ─────────────

  private async mrsList(a: Obj) {
    const state = str(a.state) ?? 'open';
    const inbox = o(
      await this.d.api.get(`/api/mrs${q({ state, repo: str(a.repo) ?? undefined })}`),
    );
    const person = str(a.person);
    let items = arr(inbox.items);
    if (a.mine !== false) items = items.filter((m) => m.mine === true);
    if (person) {
      items = items.filter(
        (m) => has(m.author, person) || arr(m.reviewers).some((r) => has(r.username, person)),
      );
    }
    const limit = limitOf(a.limit, 12, 30);
    return {
      total: items.length,
      configuredReviewers: inbox.reviewers ?? [],
      items: items.slice(0, limit).map((m) => ({
        repo: m.repoId,
        iid: m.iid,
        title: clip(m.title, 90),
        state: m.state,
        draft: m.draft,
        author: m.author,
        branch: m.sourceBranch,
        pipeline: str(o(m.headPipeline).status),
        updated: num(m.updatedAt) ? day(num(m.updatedAt)!) : null,
        lastCommentAt: num(m.lastNoteAt) ? day(num(m.lastNoteAt)!) : null,
        needs: str(o(m.action).label),
        yourTurn: o(m.action).yours === true,
        approvedBy: m.approvedBy,
        reviewers: arr(m.reviewers).map((r) => ({
          username: r.username,
          approved: r.approved,
          commented: r.commented,
        })),
        unreadNotes: m.unreadNotes,
        unresolvedThreads: m.unresolvedCount ?? 0,
      })),
    };
  }

  private async mrThreads(a: Obj) {
    const repo = str(a.repo);
    const iid = num(a.iid);
    if (!repo || !iid) throw new Error('repo and iid are required (see mrs_list)');
    const d = o(await this.d.api.get(`/api/mrs/${encodeURIComponent(repo)}/${iid}`));
    const person = str(a.person);
    const onlyOpen = a.unresolved_only !== false;
    let threads = arr(o(d.discussions).threads);
    if (onlyOpen) threads = threads.filter((t) => !(t.resolvable === true && t.resolved === true));
    if (person) threads = threads.filter((t) => arr(t.notes).some((n) => has(n.author, person)));
    const limit = limitOf(a.limit, 8, 20);
    const mr = o(d.mr);
    return {
      mr: {
        repo,
        iid,
        title: clip(mr.title, 90),
        state: mr.state,
        pipeline: str(o(o(d.pipeline).value).status),
      },
      approvedBy: o(d.approvals).approvedBy ?? [],
      threadsTotal: threads.length,
      threads: threads.slice(0, limit).map((t) => ({
        id: t.id,
        kind: t.resolvable === false ? 'comment' : 'review thread',
        resolved: t.resolved === true,
        file: str(o(t.code).path),
        line: num(o(t.code).newLine),
        notes: arr(t.notes)
          .slice(-4)
          .map((n) => ({
            author: n.author,
            on: num(n.createdAt) ? day(num(n.createdAt)!) : null,
            text: clip(n.body, 2000),
          })),
      })),
    };
  }

  private async branchesRecent(a: Obj) {
    const days = limitOf(a.days, 7, 90);
    const since = this.now() - days * 86_400_000;
    const query = str(a.query);
    let repos: string[];
    const one = str(a.repo);
    if (one) repos = [one];
    else {
      const inbox = o(await this.d.api.get('/api/mrs?state=open'));
      repos = arr(inbox.repos)
        .flatMap((r) => (typeof r.id === 'string' ? [r.id] : []))
        .slice(0, 8);
    }
    const out: Obj[] = [];
    for (const repo of repos) {
      let list: Obj;
      try {
        list = o(await this.d.api.get(`/api/branches${q({ repo })}`));
      } catch {
        continue; // a repo with no workspace on this Mac: skip it
      }
      for (const b of arr(list.rows)) {
        const at = num(b.committedAt);
        if (b.isBase === true || at === null || at < since) continue;
        if (a.mine !== false && b.mine === false) continue;
        const card = o(b.card);
        const mr = o(b.mr);
        if (
          query &&
          !(
            has(b.name, query) ||
            has(b.subject, query) ||
            has(card.title, query) ||
            has(mr.title, query)
          )
        )
          continue;
        out.push({
          repo,
          branch: b.name,
          committedOn: day(at),
          daysAgo: Math.floor((this.now() - at) / 86_400_000),
          author: b.author,
          subject: clip(b.subject, 80),
          mr: b.mr ? { iid: mr.iid, title: clip(mr.title, 70) } : null,
          card: b.card ? { title: clip(card.title, 70), status: card.status } : null,
          merged: b.merged === true,
          _at: at,
        });
      }
    }
    out.sort((x, y) => (y._at as number) - (x._at as number));
    const limit = limitOf(a.limit, 10, 25);
    return { total: out.length, branches: out.slice(0, limit).map(({ _at, ...rest }) => rest) };
  }

  private async cardsSearch(a: Obj) {
    const state = o(await this.d.api.get('/api/state'));
    const query = str(a.query);
    const status = str(a.status);
    let cards = arr(state.cards);
    if (a.mine !== false) cards = cards.filter((c) => c.mine === true);
    if (status) cards = cards.filter((c) => has(c.status, status));
    if (query)
      cards = cards.filter(
        (c) => has(c.title, query) || has(c.status, query) || has(c.branchName, query),
      );
    cards.sort((x, y) => (num(y.lastEditedAt) ?? 0) - (num(x.lastEditedAt) ?? 0));
    const limit = limitOf(a.limit, 10, 25);
    return {
      total: cards.length,
      cards: cards.slice(0, limit).map((c) => ({
        title: clip(c.title, 90),
        status: c.status,
        type: c.type,
        assignees: c.assignees,
        branch: c.branchName,
        edited: num(c.lastEditedAt) ? day(num(c.lastEditedAt)!) : null,
      })),
    };
  }

  private async buildsList(a: Obj) {
    const l = o(await this.d.api.get('/api/builds'));
    return {
      runningJobId: l.runningJobId,
      builds: arr(l.items)
        .slice(0, limitOf(a.limit, 6, 15))
        .map((b) => {
          const j = o(b.job);
          return {
            id: j.id,
            repo: j.repoId,
            kind: j.kind,
            status: j.status,
            step: j.currentStep,
            branch: j.branch,
            flavor: j.flavor,
            version: j.version,
            error: j.error ? clip(j.error, 140) : null,
            started: num(j.createdAt) ? day(num(j.createdAt)!) : null,
          };
        }),
    };
  }

  /** The workspaces a Flutter device list can come from. */
  private async workspaces(): Promise<string[]> {
    const w = o(await this.d.api.get('/api/cockpit/workspaces'));
    return arr(w.items)
      .filter((x) => x.kind !== 'worktree' && typeof x.id === 'string')
      .map((x) => x.id as string);
  }

  private async devicesOf(ws: string): Promise<{ running: Obj[]; bootable: Obj[] }> {
    const r = o(await this.d.api.get(`/api/cockpit/ws/${encodeURIComponent(ws)}/devices`));
    const items = arr(r.items);
    return {
      running: items.filter((x) => x.source === 'device'),
      bootable: items.filter((x) => x.source === 'emulator'),
    };
  }

  private async devicesList() {
    for (const ws of await this.workspaces()) {
      try {
        const { running, bootable } = await this.devicesOf(ws);
        if (running.length + bootable.length === 0) continue;
        const pick = (x: Obj) => ({
          id: x.id,
          name: x.name,
          platform: x.platform,
          emulator: x.emulator,
        });
        return { running: running.map(pick), bootableEmulators: bootable.map(pick) };
      } catch {
        /* a workspace that is not a Flutter project: try the next */
      }
    }
    return {
      running: [],
      bootableEmulators: [],
      note: 'No devices or emulators found. Is Flutter set up on this Mac?',
    };
  }

  /** Every live chat with the names it can be found by (workspace, chat project, folder). */
  private async chatRows(): Promise<ChatRow[]> {
    const safe = async (path: string, key: string): Promise<Obj[]> => {
      try {
        return arr(o(await this.d.api.get(path))[key]);
      } catch {
        return [];
      }
    };
    const [sessions, workspaces, projects] = await Promise.all([
      safe('/api/cockpit/sessions', 'items'),
      safe('/api/cockpit/workspaces', 'items'),
      safe('/api/cockpit/chats/config', 'projects'),
    ]);
    return chatRows(sessions, workspaces, projects, this.d.selfChatId?.());
  }

  private async chatsSearch(a: Obj) {
    const query = str(a.query);
    if (!query) throw new Error('query is required');
    const limit = limitOf(a.limit, 6, 15);
    const [r, rows] = await Promise.all([
      this.d.api.get(`/api/cockpit/chat-storage/search${q({ q: query })}`).then(o),
      this.chatRows(),
    ]);
    const byId = new Map(rows.map((x) => [x.id, x]));
    const said = arr(r.items).map((i) => ({
      id: i.id as string,
      title: byId.get(i.id as string)?.title ?? null,
      folder: byId.get(i.id as string)?.folder ?? null,
      running: byId.get(i.id as string)?.state === 'running',
      matches: i.count,
      snippet: clip(i.snippet, 200),
    }));
    const seen = new Set(said.map((c) => c.id));
    // A chat's title or its workspace/folder ("Relay Company" = relay-company) also finds it, newest first.
    const named = newestFirst([...byTitle(rows, query), ...inFolder(rows, query)])
      .filter((x) => !seen.has(x.id) && (seen.add(x.id), true))
      .map((x) => ({
        id: x.id,
        title: x.title,
        folder: x.folder,
        matchedBy: inFolder([x], query).length ? 'folder' : 'title',
        running: x.state === 'running',
        ...(x.waitingCard ? { waitingCard: true } : {}),
      }));
    return {
      partial: r.partial === true,
      chats: [...named, ...said].slice(0, limit),
    };
  }

  private async chatsList(a: Obj) {
    const rows = await this.chatRows();
    const name = str(a.workspace)?.trim();
    const hits = name ? inFolder(rows, name) : rows;
    if (name && !hits.length) {
      throw new Error(
        `No workspace or folder matches "${name}". There are: ${folderNames(rows).join(', ') || 'none'}.`,
      );
    }
    const limit = limitOf(a.limit, 10, 30);
    const list = newestFirst(hits);
    return {
      total: list.length,
      chats: list.slice(0, limit).map((x) => ({
        id: x.id,
        title: clip(x.title, 90),
        folder: x.folder,
        state: x.state,
        ...(x.waitingCard ? { waitingCard: true } : {}),
        ...(x.planning ? { planning: true } : {}),
        at: x.at ? day(x.at) : null,
      })),
    };
  }

  private async chatRead(a: Obj) {
    const id = str(a.id);
    if (!id || !/^[a-z0-9-]{8,64}$/.test(id))
      throw new Error('a chat id from chats_search is required');
    const [log, rows] = await Promise.all([this.d.readChatLog(id), this.chatRows()]);
    const msgs: { who: string; text: string }[] = [];
    for (const line of log.split('\n')) {
      if (!line.startsWith('{')) continue;
      try {
        const e = JSON.parse(line) as { k?: string; text?: string };
        if (e.k === 'user' && e.text) msgs.push({ who: 'user', text: clip(e.text, 400) });
        else if (e.k === 'text' && e.text) {
          const text = parseRelayActions(e.text).rest;
          if (text) msgs.push({ who: 'agent', text: clip(text, 400) });
        }
      } catch {
        /* partial line */
      }
    }
    // The cards it waits on (a plan, questions, a permission) are what the user sees first: never leave them out.
    const pending: Obj[] = pendingAsks(log).map(spokenAsk);
    // A change Chat mode refused waits on the user too: say what it was in plain words.
    const state = chatState(log);
    if (state.blocked) {
      pending.push({
        kind: 'blocked',
        what: `Chat mode stopped a change: ${clip(state.blocked.summary || state.blocked.tool, 160)}`,
      });
    }
    const actions = state.actions.map((x, i) => spokenAction(x, i + 1));
    // A live session says whether it is on a turn; a chat that isn't live, its log (a message with no finished turn).
    const row = rows.find((x) => x.id === id);
    const running = row ? row.state === 'running' : state.turnOpen;
    return {
      id,
      running,
      ...(running
        ? { runningNote: 'A turn is running right now; session_interrupt stops it.' }
        : {}),
      total: msgs.length,
      last: msgs.slice(-limitOf(a.last, 8, 20)),
      pending,
      ...(actions.length
        ? {
            actions,
            actionsNote:
              'These are the next steps the agent suggested as buttons. Run one with chat_action (n or label).',
          }
        : {}),
      ...(pending.length
        ? {
            note: 'This chat is waiting on the card(s) in `pending`; answer them with chat_answer (a `blocked` entry: action allow_blocked).',
          }
        : {}),
    };
  }

  // ───────────── changes: proposed here, done after the user's yes ─────────────

  private async mrTitle(repo: string, iid: number): Promise<string> {
    try {
      const d = o(await this.d.api.get(`/api/mrs/${encodeURIComponent(repo)}/${iid}`));
      const t = clip(o(d.mr).title, 60);
      return t ? `${iid}, ${t}` : String(iid);
    } catch {
      return String(iid);
    }
  }

  /** Parks the change; the model is told plainly that nothing happened yet. */
  private propose(
    summary: Proposal['summary'],
    run: Proposal['run'],
    double = false,
    stops = false,
  ) {
    this.d.proposals.set({
      summary,
      run,
      ...(double ? { double: true } : {}),
      ...(stops ? { stops: true } : {}),
    });
    return {
      status: 'awaiting_confirmation',
      summary: summary.en,
      note: 'Nothing has been done. Relay now asks the user to say yes out loud and does it only then. Tell the user in one short sentence what you proposed, and do not call this again.',
    };
  }

  private mrArgs(a: Obj): { repo: string; iid: number } {
    const repo = str(a.repo);
    const iid = num(a.iid);
    if (!repo || !iid) throw new Error('repo and iid are required (see mrs_list)');
    return { repo, iid };
  }

  private bodyOf(a: Obj): string {
    const body = str(a.body)?.trim();
    if (!body) throw new Error('body is required');
    if (body.length > 4000) throw new Error('the comment is too long');
    return body;
  }

  /** What was said back after the change, honest about Relay's dry-run switch. */
  private done(r: unknown, lang: 'id' | 'en', en: string, id: string): string {
    const text = lang === 'id' ? id : en;
    if (o(r).dryRun === true)
      return lang === 'id'
        ? `Mode uji coba (dry-run) aktif, jadi tidak ada yang benar-benar dikirim. ${text}`
        : `Relay is in dry-run mode, so nothing was really sent. ${text}`;
    return text;
  }

  private async mrNote(a: Obj) {
    const { repo, iid } = this.mrArgs(a);
    const body = this.bodyOf(a);
    const title = await this.mrTitle(repo, iid);
    const say = clip(body, 120);
    return this.propose(
      {
        en: `post a comment on MR ${title}: "${say}"`,
        id: `kirim komentar di MR ${title}: "${say}"`,
      },
      async (lang) => {
        const r = await this.d.api.post(`/api/mrs/${encodeURIComponent(repo)}/${iid}/note`, {
          body,
        });
        return this.done(r, lang, 'Done, the comment is posted.', 'Selesai, komentarnya terkirim.');
      },
    );
  }

  private async mrReply(a: Obj) {
    const { repo, iid } = this.mrArgs(a);
    const body = this.bodyOf(a);
    const discussionId = str(a.thread);
    if (!discussionId) throw new Error('thread is required (see mr_threads)');
    const title = await this.mrTitle(repo, iid);
    const say = clip(body, 120);
    return this.propose(
      {
        en: `reply in that thread on MR ${title}: "${say}"`,
        id: `balas thread itu di MR ${title}: "${say}"`,
      },
      async (lang) => {
        const r = await this.d.api.post(`/api/mrs/${encodeURIComponent(repo)}/${iid}/reply`, {
          discussionId,
          body,
        });
        return this.done(r, lang, 'Done, the reply is posted.', 'Selesai, balasannya terkirim.');
      },
    );
  }

  private async mrApprove(a: Obj) {
    const { repo, iid } = this.mrArgs(a);
    const approved = a.approved !== false;
    const title = await this.mrTitle(repo, iid);
    return this.propose(
      approved
        ? { en: `approve MR ${title}`, id: `menyetujui (approve) MR ${title}` }
        : {
            en: `take back your approval of MR ${title}`,
            id: `menarik approval Anda di MR ${title}`,
          },
      async (lang) => {
        const r = await this.d.api.post(`/api/mrs/${encodeURIComponent(repo)}/${iid}/approve`, {
          approved,
        });
        return this.done(
          r,
          lang,
          approved ? 'Done, the MR is approved.' : 'Done, your approval is taken back.',
          approved ? 'Selesai, MR-nya disetujui.' : 'Selesai, approval Anda ditarik.',
        );
      },
    );
  }

  private async cardSetStatus(a: Obj) {
    const id = str(a.id);
    const status = str(a.status);
    if (!id || !status) throw new Error('id and status are required (see cards_search)');
    const path = `/api/cards/${encodeURIComponent(id)}/status`;
    // Relay's own preview checks the change and says what it would be; it also turns an unknown status into an error now.
    const pv = o(await this.d.api.post(`${path}/preview`, { status }));
    const title = clip(pv.cardTitle, 60) || 'the card';
    const after = str(pv.after) ?? status;
    const before = str(pv.before);
    const reason = pv.reasonRequired === true ? clip(a.reason, 1000) : '';
    if (pv.reasonRequired === true && !reason) {
      throw new Error(
        `Moving a card to ${after} needs a reason. Ask the user why out loud, then call card_set_status again with reason.`,
      );
    }
    return this.propose(
      {
        en: `move the card "${title}" ${before ? `from ${before} ` : ''}to ${after}${reason ? `, reason: ${reason}` : ''}`,
        id: `pindahkan kartu "${title}" ${before ? `dari ${before} ` : ''}ke ${after}${reason ? `, alasan: ${reason}` : ''}`,
      },
      async (lang) => {
        // A fresh token: the answer may have come after the first one expired.
        const fresh = o(await this.d.api.post(`${path}/preview`, { status }));
        const r = await this.d.api.post(
          `${path}`,
          { status, confirmToken: fresh.confirmToken, ...(reason ? { reason } : {}) },
          'PATCH',
        );
        return this.done(
          r,
          lang,
          `Done, the card is now ${after}.`,
          `Selesai, kartunya sekarang ${after}.`,
        );
      },
    );
  }

  // ───────────── actions ─────────────

  // ───────────── Cockpit, builds, pipelines, MR lifecycle ─────────────

  private async pipelinesList(a: Obj) {
    const repo = str(a.repo);
    if (!repo) throw new Error('repo is required');
    const r = o(
      await this.d.api.get(
        `/api/pipelines/${encodeURIComponent(repo)}${q({ ref: str(a.ref) ?? undefined })}`,
      ),
    );
    return {
      pipelines: arr(r.items)
        .slice(0, limitOf(a.limit, 6, 20))
        .map((p) => ({
          id: p.id,
          ref: p.ref,
          status: p.status,
          by: p.user,
          at: str(p.createdAt)?.slice(0, 16) ?? null,
        })),
    };
  }

  private sessionId(a: Obj): string {
    const id = str(a.id);
    if (!id || !/^[a-z0-9-]{8,64}$/.test(id))
      throw new Error('a session or chat id from chats_search is required');
    return id;
  }

  private async sessionTitle(id: string): Promise<string> {
    try {
      const s = arr(o(await this.d.api.get('/api/cockpit/sessions')).items).find(
        (x) => x.id === id,
      );
      return clip(s?.title, 60) || id;
    } catch {
      return id;
    }
  }

  private async chatStart(a: Obj) {
    const prompt = str(a.prompt)?.trim();
    if (!prompt) throw new Error('prompt is required');
    if (prompt.length > 8000) throw new Error('the message is too long');
    const mode = ['plan', 'grill', 'acceptEdits', 'ask'].includes(str(a.mode) ?? '')
      ? (str(a.mode) as 'plan' | 'grill' | 'acceptEdits' | 'ask')
      : 'plan';
    const say = clip(prompt, 120);
    const named = {
      plan: 'Plan first',
      grill: 'Grill me',
      acceptEdits: 'Allow everything',
      ask: 'Chat',
    }[mode];
    return this.propose(
      {
        en: `start a new Cockpit chat (${named}) with: "${say}"`,
        id: `mulai chat Cockpit baru (${named}) dengan: "${say}"`,
      },
      async (lang) => {
        // Grill me is Plan first whose first message asks the agent to grill the user (as the Cockpit does).
        const s = o(
          await this.d.api.post('/api/cockpit/chats', { mode: mode === 'grill' ? 'plan' : mode }),
        );
        const id = str(s.id);
        if (!id) throw new Error('the chat did not start');
        await this.d.api.post(`/api/cockpit/sessions/${id}/prompt`, {
          data: mode === 'grill' ? withGrill(prompt) : prompt,
        });
        return lang === 'id'
          ? 'Selesai, chat barunya sudah mulai di Cockpit.'
          : 'Done, the new chat is running in the Cockpit.';
      },
    );
  }

  private async sessionPrompt(a: Obj) {
    const id = this.sessionId(a);
    const text = str(a.text)?.trim();
    if (!text) throw new Error('text is required');
    if (text.length > 8000) throw new Error('the message is too long');
    const title = await this.sessionTitle(id);
    const say = clip(text, 120);
    return this.propose(
      {
        en: `send to "${title}": "${say}"`,
        id: `kirim ke "${title}": "${say}"`,
      },
      async (lang) => {
        await this.d.api.post(`/api/cockpit/sessions/${id}/prompt`, { data: text });
        return lang === 'id' ? 'Selesai, pesannya terkirim.' : 'Done, the message is sent.';
      },
    );
  }

  /** The chat `chat_answer` is about: the one named, else the one open in the tab, else the only one waiting. */
  private async answerTarget(a: Obj): Promise<{ id: string; asks: AskEvent[] }> {
    const self = this.d.selfChatId?.();
    const named = str(a.id) ? this.sessionId(a) : sessionFromPage(this.d.openPage?.get());
    if (named && named !== self) {
      const asks = pendingAsks(await this.d.readChatLog(named));
      if (asks.length || str(a.id)) return { id: named, asks };
    }
    const waiting = arr(o(await this.d.api.get('/api/cockpit/sessions')).items).filter(
      (s) => s.waiting === true && s.asking !== false && typeof s.id === 'string' && s.id !== self,
    );
    const found: { id: string; asks: AskEvent[] }[] = [];
    for (const s of waiting) {
      const asks = pendingAsks(await this.d.readChatLog(s.id as string));
      if (asks.length) found.push({ id: s.id as string, asks });
    }
    if (found.length === 1) return found[0]!;
    if (!found.length) throw new Error('No chat is waiting on a plan, question or permission.');
    const titles = await Promise.all(found.map((f) => this.sessionTitle(f.id)));
    throw new Error(
      `Several chats are waiting: ${titles.map((t, i) => `"${t}" (${found[i]!.id})`).join(', ')}. Ask the user which one.`,
    );
  }

  private async chatAnswer(a: Obj) {
    if (str(a.action) === 'allow_blocked') return this.allowBlocked(a);
    const action = str(a.action) as AnswerAction | null;
    if (!action || !ANSWER_ACTIONS.includes(action)) throw new Error('action is required');
    const { id, asks } = await this.answerTarget(a);
    const askId = str(a.askId);
    const fitting = asks.filter((x) => (askId ? x.id === askId : actionFits(x, action)));
    const ask = fitting[fitting.length - 1];
    if (!ask) {
      throw new Error(
        asks.length
          ? `That chat waits on a ${asks.map((x) => x.ask).join(' and a ')} card, not one that takes "${action}".`
          : 'That chat is not waiting on any card.',
      );
    }
    if (!actionFits(ask, action)) throw new Error(`A ${ask.ask} card does not take "${action}".`);
    const title = await this.sessionTitle(id);
    const message = str(a.message)?.trim().slice(0, 8000) || undefined;
    const send = async (cmd: ConversationCommand) => {
      try {
        await this.d.api.post(`/api/cockpit/sessions/${id}/input`, { data: JSON.stringify(cmd) });
      } catch (e) {
        if (/ask_gone|no longer open/.test((e as Error).message))
          throw new Error('that card is already closed', { cause: e });
        throw e;
      }
    };

    if (action === 'answer') {
      const mapped = mapAnswers(ask, o(a.answers));
      if ('missing' in mapped)
        throw new Error(
          `Still unanswered: ${mapped.missing.map((m) => `"${clip(m, 80)}"`).join(', ')}. Ask the user, one at a time.`,
        );
      const cmd: ConversationCommand = {
        type: 'answer',
        id: ask.id,
        allow: true,
        answers: mapped.answers,
      };
      const list = Object.values(mapped.answers).join('; ');
      if (this.d.confirmAnswers?.()) {
        return this.propose(
          {
            en: `send these answers to "${title}": ${clip(list, 200)}`,
            id: `kirim jawaban ini ke "${title}": ${clip(list, 200)}`,
          },
          async (lang) => {
            await send(cmd);
            return lang === 'id' ? 'Selesai, jawabannya terkirim.' : 'Done, the answers are sent.';
          },
        );
      }
      await send(cmd);
      return { status: 'sent', chat: title, answers: mapped.answers };
    }

    if (action === 'split') {
      const exec = a.model === 'exec' && ask.exec ? { execModel: true } : {};
      return this.propose(
        {
          en: `approve the plan of "${title}" and run it in a new session`,
          id: `setujui rencana "${title}" dan jalankan di sesi baru`,
        },
        async (lang) => {
          const next = o(
            await this.d.api.post(`/api/cockpit/sessions/${id}/split`, {
              reason: 'plan',
              askId: ask.id,
              ...exec,
            }),
          );
          if (typeof next.id === 'string' && typeof next.workspaceId === 'string') {
            this.d.navigation?.set(
              `/cockpit?${new URLSearchParams({ ws: next.workspaceId, session: next.id, tab: 'agent' }).toString()}`,
            );
          }
          return lang === 'id'
            ? 'Selesai, rencananya jalan di sesi baru.'
            : 'Done, the plan runs in a new session.';
        },
      );
    }

    const execModel = a.model === 'exec' && !!ask.exec;
    const cmd = answerCommand(ask, action, { ...(message ? { message } : {}), execModel });
    const model = ask.exec
      ? execModel
        ? { en: ` on ${ask.exec.model}`, id: ` dengan ${ask.exec.model}` }
        : { en: ', keeping its model', id: ', model tetap' }
      : { en: '', id: '' };
    const say: Record<typeof action, { en: string; id: string }> = {
      approve: {
        en: `approve the plan of "${title}"${model.en}`,
        id: `setujui rencana "${title}"${model.id}`,
      },
      reject: { en: `reject the plan of "${title}"`, id: `tolak rencana "${title}"` },
      revise: {
        en: `ask "${title}" to change its plan: "${clip(message, 100)}"`,
        id: `minta "${title}" mengubah rencananya: "${clip(message, 100)}"`,
      },
      discuss: {
        en: `talk over the plan of "${title}": "${clip(message, 100)}"`,
        id: `bahas rencana "${title}": "${clip(message, 100)}"`,
      },
      allow: {
        en: `allow "${title}" to use ${ask.tool}${ask.detail ? `: ${clip(ask.detail, 80)}` : ''}`,
        id: `izinkan "${title}" memakai ${ask.tool}${ask.detail ? `: ${clip(ask.detail, 80)}` : ''}`,
      },
      deny: { en: `deny ${ask.tool} in "${title}"`, id: `tolak ${ask.tool} di "${title}"` },
    };
    return this.propose(say[action], async (lang) => {
      await send(cmd);
      return lang === 'id' ? 'Selesai, sudah dijawab.' : 'Done, it is answered.';
    });
  }

  /** The chat a suggested action or a blocked change is about: the one named, the open one, else the only candidate. */
  private async actionTarget(
    a: Obj,
    wants: (s: ReturnType<typeof chatState>) => boolean,
  ): Promise<{ id: string; state: ReturnType<typeof chatState> }> {
    const self = this.d.selfChatId?.();
    const named = str(a.id) ? this.sessionId(a) : sessionFromPage(this.d.openPage?.get());
    if (named && named !== self) {
      const state = chatState(await this.d.readChatLog(named));
      if (wants(state) || str(a.id)) return { id: named, state };
    }
    const waiting = arr(o(await this.d.api.get('/api/cockpit/sessions')).items).filter(
      (s) => s.waiting === true && typeof s.id === 'string' && s.id !== self,
    );
    const found: { id: string; state: ReturnType<typeof chatState> }[] = [];
    for (const s of waiting) {
      const state = chatState(await this.d.readChatLog(s.id as string));
      if (wants(state)) found.push({ id: s.id as string, state });
    }
    if (found.length === 1) return found[0]!;
    if (!found.length) throw new Error('No chat has suggested actions or a blocked change.');
    const titles = await Promise.all(found.map((f) => this.sessionTitle(f.id)));
    throw new Error(
      `Several chats fit: ${titles.map((t, i) => `"${t}" (${found[i]!.id})`).join(', ')}. Ask the user which one.`,
    );
  }

  private async sessionInfo(id: string): Promise<{ title: string; ws: string | null }> {
    try {
      const s = arr(o(await this.d.api.get('/api/cockpit/sessions')).items).find(
        (x) => x.id === id,
      );
      return { title: clip(s?.title, 60) || id, ws: str(s?.workspaceId) };
    } catch {
      return { title: id, ws: null };
    }
  }

  private async allowBlocked(a: Obj) {
    const { id, state } = await this.actionTarget(a, (s) => !!s.blocked);
    if (!state.blocked) throw new Error('That chat has no blocked change to allow.');
    const title = await this.sessionTitle(id);
    const what = clip(state.blocked.summary || state.blocked.tool, 100);
    return this.propose(
      {
        en: `let "${title}" make the change it was stopped from (${what}) and go ahead`,
        id: `izinkan "${title}" melanjutkan perubahan yang tadi tertahan (${what})`,
      },
      async (lang) => {
        await this.d.api.post(`/api/cockpit/sessions/${id}/input`, {
          data: JSON.stringify({ type: 'mode', mode: 'acceptEdits' }),
        });
        await this.d.api.post(`/api/cockpit/sessions/${id}/prompt`, {
          data: 'Go ahead and make that change.',
        });
        return lang === 'id'
          ? 'Selesai, perubahannya diizinkan dan dilanjutkan.'
          : 'Done, the change is allowed and going ahead.';
      },
    );
  }

  private goTo(path: string): void {
    if (!this.d.navigation) throw new Error('No browser tab to open it in.');
    this.d.navigation.set(path);
  }

  private async chatAction(a: Obj) {
    const { id, state } = await this.actionTarget(a, (s) => s.actions.length > 0);
    const act = pickAction(state.actions, num(a.n), str(a.label));
    if ('error' in act) throw new Error(act.error);
    const { title, ws } = await this.sessionInfo(id);
    const chatPath = (extra = '') =>
      `/cockpit?${new URLSearchParams({ ...(ws ? { ws } : {}), session: id }).toString()}${extra}`;
    switch (act.kind) {
      // The path came from the agent's block, which only keeps in-app paths: the same as its button.
      case 'page':
        this.goTo(act.path);
        return { status: 'opened', label: act.label };
      case 'file':
        if (!ws) throw new Error('That chat has no workspace to show the file in.');
        this.goTo(chatPath(`&tab=files&file=${encodeURIComponent(act.path)}`));
        return { status: 'opened', label: act.label };
      case 'link':
        if (!this.d.effects) throw new Error('No browser tab to open it in.');
        this.d.effects.setUrl(act.url);
        return { status: 'opened', label: act.label };
      case 'reply': {
        const text = act.text;
        const needsAllow = act.mode === 'acceptEdits' && state.mode !== 'acceptEdits';
        return this.propose(
          {
            en: `send "${clip(act.label, 80)}" to "${title}"`,
            id: `kirim "${clip(act.label, 80)}" ke "${title}"`,
          },
          async (lang) => {
            if (needsAllow) {
              await this.d.api.post(`/api/cockpit/sessions/${id}/input`, {
                data: JSON.stringify({ type: 'mode', mode: 'acceptEdits' }),
              });
            }
            await this.d.api.post(`/api/cockpit/sessions/${id}/prompt`, { data: text });
            return lang === 'id' ? 'Selesai, pesannya terkirim.' : 'Done, the message is sent.';
          },
        );
      }
      case 'run': {
        const command = act.command;
        const effects = this.d.effects;
        if (!effects) throw new Error('No browser tab to run it in.');
        return this.propose(
          {
            en: `run "${clip(act.label, 80)}" in "${title}"`,
            id: `jalankan "${clip(act.label, 80)}" di "${title}"`,
          },
          (lang) => {
            this.d.navigation?.set(chatPath('&tab=agent'));
            effects.setRun({ sessionId: id, command });
            return Promise.resolve(
              lang === 'id' ? 'Siap, saya jalankan di chat itu.' : 'Okay, running it in that chat.',
            );
          },
          isRiskyCommand(command),
        );
      }
      default:
        throw new Error(
          'That one is a Test Bench step the user must click themselves. Tell them where to find it.',
        );
    }
  }

  /** The chat to interrupt: the one named, else the one open in the tab, else the only one running a turn. */
  private async interruptTarget(a: Obj): Promise<string> {
    if (str(a.id)) return this.sessionId(a);
    const self = this.d.selfChatId?.();
    const open = sessionFromPage(this.d.openPage?.get());
    if (open && open !== self) return open;
    const running = arr(o(await this.d.api.get('/api/cockpit/sessions')).items).filter(
      (s) => s.state === 'running' && typeof s.id === 'string' && s.id !== self,
    );
    if (running.length === 1) return running[0]!.id as string;
    if (!running.length) throw new Error('No chat is running a turn right now.');
    const titles = running.map((s) => `"${clip(s.title, 60) || String(s.id)}" (${String(s.id)})`);
    throw new Error(`Several chats are running: ${titles.join(', ')}. Ask the user which one.`);
  }

  private async sessionInterrupt(a: Obj) {
    const id = await this.interruptTarget(a);
    const title = await this.sessionTitle(id);
    return this.propose(
      { en: `stop what "${title}" is doing now`, id: `hentikan proses "${title}" sekarang` },
      async (lang) => {
        await this.d.api.post(`/api/cockpit/sessions/${id}/input`, {
          data: JSON.stringify({ type: 'interrupt' }),
        });
        return lang === 'id' ? 'Selesai, sudah dihentikan.' : 'Done, it stopped.';
      },
      false,
      true,
    );
  }

  private async sessionStop(a: Obj) {
    const id = this.sessionId(a);
    const title = await this.sessionTitle(id);
    return this.propose(
      { en: `kill the session "${title}"`, id: `matikan sesi "${title}"` },
      async (lang) => {
        await this.d.api.post(`/api/cockpit/sessions/${id}/kill`, {});
        return lang === 'id' ? 'Selesai, sesinya dimatikan.' : 'Done, the session is killed.';
      },
      true,
      true,
    );
  }

  private buildId(a: Obj): string {
    const id = str(a.id);
    if (!id || id.length > 64) throw new Error('a build id from builds_list is required');
    return id;
  }

  private async buildStart(a: Obj) {
    const repo = str(a.repo);
    if (!repo) throw new Error('repo is required');
    const mode = str(a.mode) === 'prod' ? 'prod' : 'staging';
    const flavor = str(a.flavor);
    const what = `${repo} ${mode}${flavor ? ` (${flavor})` : ''}`;
    return this.propose(
      { en: `start a ${what} build`, id: `mulai build ${what}` },
      async (lang) => {
        await this.d.api.post('/api/builds', { repo, mode, ...(flavor ? { flavor } : {}) });
        return lang === 'id' ? 'Selesai, build-nya masuk antrean.' : 'Done, the build is queued.';
      },
    );
  }

  private async buildRetry(a: Obj) {
    const id = this.buildId(a);
    return this.propose(
      { en: `run build ${id} again`, id: `jalankan ulang build ${id}` },
      async (lang) => {
        await this.d.api.post(`/api/builds/${encodeURIComponent(id)}/retry`, {});
        return lang === 'id' ? 'Selesai, build-nya diulang.' : 'Done, the build runs again.';
      },
    );
  }

  private async buildSendQa(a: Obj) {
    const id = this.buildId(a);
    return this.propose(
      { en: `upload build ${id} to Drive for QA`, id: `unggah build ${id} ke Drive untuk QA` },
      async (lang) => {
        await this.d.api.post(`/api/builds/${encodeURIComponent(id)}/upload`, {});
        return lang === 'id'
          ? 'Selesai, APK-nya sedang diunggah untuk QA.'
          : 'Done, the APK is uploading for QA.';
      },
    );
  }

  private async pipelineRun(a: Obj) {
    const repo = str(a.repo);
    const ref = str(a.ref);
    if (!repo || !ref) throw new Error('repo and ref are required');
    return this.propose(
      { en: `run a pipeline on ${repo} ${ref}`, id: `jalankan pipeline di ${repo} ${ref}` },
      async (lang) => {
        const r = await this.d.api.post(`/api/pipelines/${encodeURIComponent(repo)}/run`, {
          ref,
        });
        return this.done(r, lang, 'Done, the pipeline is started.', 'Selesai, pipeline-nya jalan.');
      },
    );
  }

  private async pipelineRetry(a: Obj) {
    const repo = str(a.repo);
    const id = num(a.id);
    if (!repo || !id) throw new Error('repo and id are required (see pipelines_list)');
    return this.propose(
      { en: `retry pipeline ${id} of ${repo}`, id: `ulangi pipeline ${id} di ${repo}` },
      async (lang) => {
        const r = await this.d.api.post(
          `/api/pipelines/${encodeURIComponent(repo)}/${id}/retry`,
          {},
        );
        return this.done(
          r,
          lang,
          'Done, the pipeline is retried.',
          'Selesai, pipeline-nya diulang.',
        );
      },
    );
  }

  private async mrCreate(a: Obj) {
    const repo = str(a.repo);
    const branch = str(a.branch);
    if (!repo || !branch) throw new Error('repo and branch are required (see branches_recent)');
    const reasons = {
      ...(clip(a.skipReviewReason, 500) ? { skipReviewReason: clip(a.skipReviewReason, 500) } : {}),
      ...(clip(a.skipTestReason, 500) ? { skipTestReason: clip(a.skipTestReason, 500) } : {}),
    };
    return this.propose(
      {
        en: `open a merge request from ${branch} on ${repo}`,
        id: `buat merge request dari ${branch} di ${repo}`,
      },
      async (lang) => {
        const r = o(await this.d.api.post('/api/mr-create', { repoId: repo, branch, ...reasons }));
        const iid = num(r.iid);
        return this.done(
          r,
          lang,
          `Done, the merge request${iid ? ` ${iid}` : ''} is open.`,
          `Selesai, merge request${iid ? ` ${iid}` : ''} sudah dibuat.`,
        );
      },
    );
  }

  private async mrMerge(a: Obj) {
    const { repo, iid } = this.mrArgs(a);
    const title = await this.mrTitle(repo, iid);
    return this.propose({ en: `merge MR ${title}`, id: `merge MR ${title}` }, async (lang) => {
      const r = await this.d.api.post(`/api/mrs/${encodeURIComponent(repo)}/${iid}/merge`, {});
      return this.done(r, lang, 'Done, the MR is merged.', 'Selesai, MR-nya sudah di-merge.');
    });
  }

  private async mrClose(a: Obj) {
    const { repo, iid } = this.mrArgs(a);
    const title = await this.mrTitle(repo, iid);
    return this.propose(
      { en: `close MR ${title} without merging`, id: `tutup MR ${title} tanpa merge` },
      async (lang) => {
        const r = await this.d.api.post(`/api/mrs/${encodeURIComponent(repo)}/${iid}/close`, {});
        return this.done(r, lang, 'Done, the MR is closed.', 'Selesai, MR-nya ditutup.');
      },
      true,
    );
  }

  // ───────────── any other route ─────────────

  private apiRoutes(a: Obj) {
    const words = (str(a.search) ?? '')
      .toLowerCase()
      .split(/[\s/]+/)
      .filter(Boolean);
    const all = (this.d.routes?.() ?? []).filter(
      (r) => r.method !== 'HEAD' && !refusal('GET', r.url.replace(/:[a-zA-Z]+/g, 'x')),
    );
    const hits = all.filter((r) => words.every((w) => r.url.toLowerCase().includes(w)));
    return Promise.resolve({
      total: hits.length,
      routes: hits.slice(0, limitOf(a.limit, 30, 80)).map((r) => `${r.method} ${r.url}`),
    });
  }

  private async relayApi(a: Obj) {
    const method = (str(a.method) ?? 'GET').toUpperCase() as ApiMethod;
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method))
      throw new Error('method must be GET, POST, PUT, PATCH or DELETE');
    const path = (str(a.path) ?? '').trim();
    const body = a.body && typeof a.body === 'object' ? a.body : undefined;
    const why = refusal(method, path, body);
    if (why) throw new Error(why);
    const request = this.d.api.request?.bind(this.d.api);
    if (!request) throw new Error('relay_api is not available here');
    const preview = isPreviewRead(method, path);
    if (method === 'GET' || preview) {
      const out = JSON.stringify(
        redact(await (preview ? request(method, path, body ?? {}) : request('GET', path))),
      );
      return out.length > 8000
        ? { truncated: true, json: `${out.slice(0, 8000)}…` }
        : { json: JSON.parse(out) as unknown };
    }
    const en = clip(a.summary_en, 160);
    const id = clip(a.summary_id, 160);
    if (!en || !id || TECHNICAL.test(en) || TECHNICAL.test(id)) {
      throw new Error(
        'Say what this does in plain words for the user, in summary_en and summary_id (for example "switch the AI language to Indonesian"). No routes, methods or field names. Call relay_api again with both.',
      );
    }
    return this.propose(
      { en, id },
      async (lang) => {
        const r = await request(method, path, body ?? (method === 'DELETE' ? undefined : {}));
        return this.done(r, lang, 'Done.', 'Selesai.');
      },
      isDelete(method, path),
    );
  }

  private uiLanguage(a: Obj) {
    const lang = a.lang === 'id' || a.lang === 'en' ? a.lang : null;
    if (!lang) return Promise.reject(new Error("lang must be 'id' or 'en'."));
    if (!this.d.effects) return Promise.reject(new Error('No browser tab to switch.'));
    this.d.effects.setLang(lang);
    return Promise.resolve({ switching: lang });
  }

  private uiAppearance(a: Obj) {
    const { patch, bad } = parseAppearance(a);
    if (bad.length)
      return Promise.reject(
        new Error(
          bad.map((k) => `${k} must be one of ${APPEARANCE_CHOICES[k].join(', ')}.`).join(' '),
        ),
      );
    if (!Object.keys(patch).length)
      return Promise.reject(new Error('Pass at least one setting to change.'));
    if (!this.d.effects?.setAppearance)
      return Promise.reject(new Error('No browser tab to change.'));
    this.d.effects.setAppearance(patch);
    return Promise.resolve({ changing: patch });
  }

  private notesList() {
    if (!this.d.notes) return Promise.reject(new Error('Notes are not available here.'));
    const notes = this.d.notes.list().map((n) => ({ id: n.id, text: n.text }));
    return Promise.resolve({ count: notes.length, notes });
  }

  private noteSave(a: Obj) {
    if (!this.d.notes) return Promise.reject(new Error('Notes are not available here.'));
    const text = str(a.text) ?? '';
    const source = a.source === 'correction' ? 'correction' : 'said';
    const replaces = str(a.replaces) ?? undefined;
    const { note, created } = this.d.notes.save(text, source, replaces);
    this.d.effects?.setNoteSaved?.(note.text);
    return Promise.resolve({ saved: note.text, id: note.id, updated: !created });
  }

  private noteForget(a: Obj) {
    if (!this.d.notes) return Promise.reject(new Error('Notes are not available here.'));
    const id = str(a.id) ?? undefined;
    const text = str(a.text) ?? undefined;
    if (!id && !text) return Promise.reject(new Error('Say which note to forget.'));
    const gone = this.d.notes.remove({ ...(id ? { id } : {}), ...(text ? { text } : {}) });
    if (!gone) return Promise.reject(new Error('No note matches that.'));
    return Promise.resolve({ forgot: gone.text });
  }

  private reportQuiet(a: Obj) {
    if (!this.d.quiets) return Promise.reject(new Error('Reports are not available here.'));
    const label = clip(a.label, 200);
    if (!label) return Promise.reject(new Error('Say what to keep quiet about.'));
    let key: string;
    if (a.kind === 'chat') {
      const id = str(a.id)?.trim();
      if (!id) return Promise.reject(new Error('Find the chat with chats_search first.'));
      key = `session:${id}`;
    } else if (a.kind === 'mr') {
      const repo = str(a.repo)?.trim();
      const iid = num(a.iid);
      if (!repo || !iid) return Promise.reject(new Error('Find the MR with mrs_list first.'));
      key = `mr:${repo}:${iid}`;
    } else {
      return Promise.reject(new Error('Only a chat or a merge request can be kept quiet.'));
    }
    const hours = num(a.hours);
    const quiet = this.d.quiets.add(key, label, ...(hours && hours > 0 ? [hours * 3_600_000] : []));
    return Promise.resolve({
      quiet: quiet.label,
      key: quiet.key,
      until: new Date(quiet.until).toISOString(),
    });
  }

  private reportUnquiet(a: Obj) {
    if (!this.d.quiets) return Promise.reject(new Error('Reports are not available here.'));
    const all = this.d.quiets.list();
    const key = str(a.key);
    const label = str(a.label)?.trim().toLowerCase();
    const hit =
      (key ? all.find((x) => x.key === key) : undefined) ??
      (label
        ? all.find(
            (x) => x.label.toLowerCase().includes(label) || label.includes(x.label.toLowerCase()),
          )
        : undefined);
    if (!hit) return Promise.reject(new Error('Nothing like that is being kept quiet.'));
    this.d.quiets.remove(hit.key);
    return Promise.resolve({ lifted: hit.label });
  }

  private reportQuietsList() {
    if (!this.d.quiets) return Promise.reject(new Error('Reports are not available here.'));
    const quiets = this.d.quiets
      .list()
      .map((x) => ({ key: x.key, label: x.label, until: new Date(x.until).toISOString() }));
    return Promise.resolve({ count: quiets.length, quiets });
  }

  private openPage(a: Obj) {
    const path = (str(a.path) ?? '').trim();
    if (!isVoicePath(path)) {
      return Promise.reject(new Error(`${path || 'That'} is not a Relay page I can open.`));
    }
    if (!this.d.navigation) return Promise.reject(new Error('No browser tab to open it in.'));
    this.d.navigation.set(path);
    return Promise.resolve({ opening: path });
  }

  private async emulatorBoot(a: Obj) {
    const want = str(a.name);
    for (const ws of await this.workspaces()) {
      let found: { running: Obj[]; bootable: Obj[] };
      try {
        found = await this.devicesOf(ws);
      } catch {
        continue;
      }
      const emulators = found.running.filter((x) => x.emulator === true);
      const running = want
        ? emulators.find((x) => has(x.name, want) || has(x.id, want))
        : emulators[0];
      if (running)
        return { status: 'already_running', device: { id: running.id, name: running.name } };
      const target = want
        ? found.bootable.find((x) => has(x.name, want) || has(x.id, want))
        : (found.bootable.find((x) => /android/i.test(String(x.platform))) ?? found.bootable[0]);
      if (!target) continue;
      await this.d.api.post(
        `/api/cockpit/ws/${encodeURIComponent(ws)}/emulators/${encodeURIComponent(String(target.id))}/launch`,
      );
      const up = await this.waitForDevice(ws, String(target.name));
      return up
        ? { status: 'booted', device: { id: up.id, name: up.name } }
        : {
            status: 'booting',
            note: 'The emulator was started but is not ready yet. Check devices_list again in a little while.',
            emulator: target.name,
          };
    }
    throw new Error(
      want ? `No emulator matching "${want}" was found.` : 'No emulators are set up on this Mac.',
    );
  }

  private async waitForDevice(ws: string, name: string): Promise<Obj | null> {
    const sleep = this.d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const until = this.now() + (this.d.bootWaitMs ?? 50_000);
    for (;;) {
      await sleep(4000);
      try {
        const { running } = await this.devicesOf(ws);
        const hit = running.find(
          (x) => x.name === name || (x.emulator === true && has(x.name, name)),
        );
        if (hit) return hit;
      } catch {
        /* still coming up */
      }
      if (this.now() >= until) return null;
    }
  }

  private async branchRun(a: Obj) {
    const repo = str(a.repo);
    const branch = str(a.branch);
    if (!repo || !branch) throw new Error('repo and branch are required (see branches_recent)');
    const prep = o(await this.d.api.post('/api/test-bench/branch', { repo, branch }));
    const ws = str(prep.workspaceId);
    if (!ws) throw new Error('Relay could not put the branch on this Mac.');
    const wanted = str(a.device);
    let { running } = await this.devicesOf(ws);
    let device = wanted
      ? running.find((x) => has(x.name, wanted) || has(x.id, wanted))
      : running[0];
    if (!device) {
      const booted = await this.emulatorBoot(wanted ? { name: wanted } : {});
      ({ running } = await this.devicesOf(ws));
      device = wanted ? running.find((x) => has(x.name, wanted) || has(x.id, wanted)) : running[0];
      if (!device) {
        return {
          status: 'device_not_ready',
          branch,
          note: 'The branch is on this Mac, but no device is ready to run it yet. Ask again in a moment.',
          emulator: booted,
        };
      }
    }
    const session = o(
      await this.d.api.post('/api/cockpit/sessions', {
        workspaceId: ws,
        kind: 'flutter',
        deviceId: String(device.id),
        ios: /ios/i.test(String(device.platform)),
      }),
    );
    return {
      status: 'started',
      repo,
      branch,
      device: { id: device.id, name: device.name },
      sessionId: session.id,
      synced: prep.synced ?? null,
      note: 'The app is building and will open on the device in a few minutes.',
    };
  }
}
