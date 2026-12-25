import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { SessionSearchHit, SessionSearchResult } from '@relay/shared';

/**
 * The Cockpit's "search messages": looks for a text in what you and the agents wrote (`user` and `text` lines of each
 * kept session's `events.ndjson`, Relay's own copy of the conversation). Case-insensitive, plain text. A time and a
 * size budget keep a big history from stalling the host: past them the result says it is partial.
 */

const ID_RE = /^[0-9a-f-]{36}$/;
/** Lines whose text is searched: your messages and the agent's answers. */
const KINDS = new Set(['user', 'text']);
const SNIPPET_AROUND = 48;
const MAX_HITS = 200;

export interface SearchBudget {
  /** Stops reading after this long (ms). */
  timeMs: number;
  /** Skips an `events.ndjson` bigger than this. */
  fileBytes: number;
  /** Stops after reading this much in total. */
  totalBytes: number;
}

export const SEARCH_BUDGET: SearchBudget = {
  timeMs: 4_000,
  fileBytes: 64 * 1024 * 1024,
  totalBytes: 512 * 1024 * 1024,
};

/** The text around the match, on one line, with "…" where it was cut. */
export function snippetOf(text: string, at: number, length: number): string {
  const from = Math.max(0, at - SNIPPET_AROUND);
  const to = Math.min(text.length, at + length + SNIPPET_AROUND);
  const body = text.slice(from, to).replace(/\s+/g, ' ').trim();
  return `${from > 0 ? '…' : ''}${body}${to < text.length ? '…' : ''}`;
}

/** The newest matching line of one conversation log, and how many lines match. */
export function searchLog(log: string, q: string): { snippet: string; count: number } | null {
  const needle = q.toLowerCase();
  // A quick look at the raw line first; JSON escapes quotes, backslashes and control characters, so a text with those
  // is only found after parsing.
  const raw = ![...needle].some((c) => c === '"' || c === '\\' || c.charCodeAt(0) < 0x20);
  let count = 0;
  let snippet: string | null = null;
  const lines = log.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line || (raw && !line.toLowerCase().includes(needle))) continue;
    let o: unknown;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof o !== 'object' || o === null) continue;
    const { k, text } = o as { k?: unknown; text?: unknown };
    if (typeof k !== 'string' || !KINDS.has(k) || typeof text !== 'string') continue;
    const at = text.toLowerCase().indexOf(needle);
    if (at < 0) continue;
    count++;
    snippet ??= snippetOf(text, at, needle.length);
  }
  return snippet === null ? null : { snippet, count };
}

/** Every kept session under `sessionsDir` whose messages hold `q`, the most recently written first. */
export async function searchSessions(
  sessionsDir: string,
  q: string,
  budget: SearchBudget = SEARCH_BUDGET,
  now: () => number = Date.now,
): Promise<SessionSearchResult> {
  const started = now();
  let names: string[];
  try {
    names = (await readdir(sessionsDir)).filter((n) => ID_RE.test(n));
  } catch {
    return { items: [], partial: false };
  }
  const files: { id: string; path: string; bytes: number; mtimeMs: number }[] = [];
  for (const id of names) {
    const path = join(sessionsDir, id, 'events.ndjson');
    try {
      const st = await stat(path);
      files.push({ id, path, bytes: st.size, mtimeMs: st.mtimeMs });
    } catch {
      /* a session without a log yet */
    }
  }
  // Newest first: when the budget runs out, the recent chats have been read.
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const items: (SessionSearchHit & { mtimeMs: number })[] = [];
  let read = 0;
  let partial = false;
  for (const f of files) {
    if (now() - started > budget.timeMs || read + f.bytes > budget.totalBytes) {
      partial = true;
      break;
    }
    if (f.bytes > budget.fileBytes) {
      partial = true;
      continue;
    }
    let log: string;
    try {
      log = await readFile(f.path, 'utf8');
    } catch {
      continue;
    }
    read += f.bytes;
    const hit = searchLog(log, q);
    if (hit) items.push({ id: f.id, ...hit, mtimeMs: f.mtimeMs });
    if (items.length >= MAX_HITS) {
      partial = true;
      break;
    }
  }
  return { items: items.map(({ mtimeMs: _m, ...it }) => it), partial };
}
