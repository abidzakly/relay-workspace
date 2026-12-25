import { z } from 'zod';

/**
 * Chat storage (Settings → Storage → Chats, and the size on each Cockpit chat). A chat's size is Relay's own copy (its
 * event log and the files sent with it) plus the agent CLI's transcript that `--resume` reads. No AI: the numbers come
 * from the files, the suggestions from fixed rules.
 */

/** The heaviest chats suggested on every scan. */
export const CHAT_STORAGE_TOP_N = 5;
/** A chat untouched this long is suggested too. */
export const CHAT_STORAGE_IDLE_DAYS = 14;
/** Slim keeps the images and files of the last this-many prompts. */
export const CHAT_SLIM_KEEP_TURNS = 10;
/** Leftover transcripts and slim backups wait this long before the safe cleanup may take them. */
export const CHAT_LEFTOVER_GRACE_DAYS = 7;

export const CHAT_TRANSCRIPT_ENGINES = ['claude', 'cursor', 'codex'] as const;
export type ChatTranscriptEngine = (typeof CHAT_TRANSCRIPT_ENGINES)[number];

/** Where a chat's bytes are. */
export interface ChatSizeParts {
  /** Relay's event log (`events.ndjson`). */
  log: number;
  /** Files sent with the chat (pasted images, documents). */
  attachments: number;
  /** The agent CLI's own transcript(s), every account copy included. */
  transcript: number;
}

export interface ChatStorageItem {
  id: string;
  title: string;
  /** A Cockpit chat (true) or an agent session of a workspace or card (false). */
  chat: boolean;
  kind: string;
  /** A turn is running now. */
  busy: boolean;
  /** The newest output, else the start. */
  lastActiveAt: number;
  bytes: number;
  parts: ChatSizeParts;
  /** The engine of the transcript found, null = none on disk (never resumed, or removed by hand). */
  engine: ChatTranscriptEngine | null;
  /** Slim is offered: a Claude transcript or chat files are there. */
  canSlim: boolean;
}

/** `GET /api/cockpit/chat-storage`: every chat with its size, and the two suggestion lists. */
export interface ChatStorageReport {
  chats: ChatStorageItem[];
  /** Ids of the heaviest chats, heaviest first. */
  biggest: string[];
  /** Ids of chats untouched for `CHAT_STORAGE_IDLE_DAYS` or more, oldest first. */
  idle: string[];
  /** The Cockpit badge limit in bytes (Settings → Storage). */
  badgeBytes: number;
  at: number;
}

export const CHAT_BREAKDOWN_KEYS = [
  'images',
  'attachments',
  'tool_output',
  'tool_calls',
  'agent_text',
  'user_text',
  'asks',
  'cursor_db',
  'other',
] as const;
export type ChatBreakdownKey = (typeof CHAT_BREAKDOWN_KEYS)[number];

export interface ChatBreakdownItem {
  key: ChatBreakdownKey;
  /** What it is: a tool name, a file name. Not translated (it comes from the transcript). */
  label: string;
  bytes: number;
  /** Which prompt it belongs to (1 = the first), when known. */
  turn: number | null;
}

/** Why a chat is big: bytes per kind, and the heaviest single items. */
export interface ChatBreakdown {
  id: string;
  bytes: number;
  parts: ChatSizeParts;
  categories: { key: ChatBreakdownKey; bytes: number }[];
  heaviest: ChatBreakdownItem[];
}

export interface ChatSlimResult {
  id: string;
  bytesBefore: number;
  bytesAfter: number;
  images: number;
  attachments: number;
}

/** Agent transcripts and slim backups nothing uses any more (host side, for the storage cleanup). */
export interface ChatLeftover {
  /** Stable while the file is unchanged. */
  id: string;
  kind: 'transcript' | 'backup';
  engine: ChatTranscriptEngine;
  /** Shown to the user: the file or folder name. */
  label: string;
  bytes: number;
  mtimeMs: number;
}

const SessionIdSchema = z.string().regex(/^[a-z0-9-]{8,64}$/);

/** The shortest and longest text the Cockpit's "search messages" looks for. */
export const SESSION_SEARCH_MIN = 3;
export const SESSION_SEARCH_MAX = 200;

/** A session whose messages hold the searched text: the newest match, cut around it, and how many lines matched. */
export interface SessionSearchHit {
  id: string;
  snippet: string;
  count: number;
}

export interface SessionSearchResult {
  items: SessionSearchHit[];
  /** The time or size budget ran out before every session was read. */
  partial: boolean;
}

/** Host operations (`CockpitHost.chatStorage`). */
export const ChatStorageOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('sizes') }),
  z.object({ op: z.literal('breakdown'), id: SessionIdSchema }),
  z.object({ op: z.literal('slim'), id: SessionIdSchema }),
  z.object({ op: z.literal('delete'), id: SessionIdSchema }),
  /** The Cockpit's "search messages": what you and the agents wrote, in Relay's copy of each kept session. */
  z.object({
    op: z.literal('search'),
    q: z.string().trim().min(SESSION_SEARCH_MIN).max(SESSION_SEARCH_MAX),
  }),
  /** `chatHome`: where plain chats run, so transcripts of chats there count as Relay's own. */
  z.object({ op: z.literal('leftovers'), chatHome: z.string().max(1024).optional() }),
  z.object({
    op: z.literal('remove-leftovers'),
    chatHome: z.string().max(1024).optional(),
    ids: z.array(z.string().min(1).max(2048)).max(2000),
  }),
]);
export type ChatStorageOp = z.infer<typeof ChatStorageOpSchema>;
