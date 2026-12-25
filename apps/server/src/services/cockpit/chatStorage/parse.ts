import type { ChatBreakdownItem, ChatBreakdownKey } from '@relay/shared';

/**
 * Pure readers of a chat's files: what each byte is (the "why is this chat big" breakdown) and the Slim rewrite of a
 * Claude transcript. No file access here, so both are tested on plain strings.
 */

export class Tally {
  readonly totals = new Map<ChatBreakdownKey, number>();
  /** Items of the same kind, label and prompt add up (ten screenshots of one prompt read as one item). */
  private readonly items = new Map<string, ChatBreakdownItem>();

  constructor(private readonly keep = 8) {}

  add(key: ChatBreakdownKey, bytes: number, label: string, turn: number | null): void {
    if (bytes <= 0) return;
    this.totals.set(key, (this.totals.get(key) ?? 0) + bytes);
    const id = `${key}\t${label}\t${turn ?? ''}`;
    const it = this.items.get(id);
    if (it) it.bytes += bytes;
    else this.items.set(id, { key, label, bytes, turn });
  }

  categories(): { key: ChatBreakdownKey; bytes: number }[] {
    return [...this.totals]
      .map(([key, bytes]) => ({ key, bytes }))
      .sort((a, b) => b.bytes - a.bytes);
  }

  heaviest(): ChatBreakdownItem[] {
    return [...this.items.values()].sort((a, b) => b.bytes - a.bytes).slice(0, this.keep);
  }
}

const bytesOf = (s: string) => Buffer.byteLength(s, 'utf8');

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };
const isObj = (v: Json | undefined): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** An inline image or document: `{type: 'image'|'document', source: {data: '<base64>'}}`. */
const isBlob = (o: Obj) =>
  (o.type === 'image' || o.type === 'document') &&
  isObj(o.source) &&
  typeof o.source.data === 'string';

/** Visits every inline image/document; `swap` returning a value replaces the block. */
function eachBlob(v: Json, at: (o: Obj) => Json | undefined): Json {
  if (Array.isArray(v)) return v.map((x) => eachBlob(x, at));
  if (!isObj(v)) return v;
  if (isBlob(v)) return at(v) ?? v;
  const out: Obj = {};
  for (const [k, x] of Object.entries(v)) out[k] = eachBlob(x, at);
  return out;
}

/** A `base64` string field (Claude's `toolUseResult.file.base64` for a Read image). */
function eachBase64(v: Json, at: (s: string) => string | undefined): Json {
  if (Array.isArray(v)) return v.map((x) => eachBase64(x, at));
  if (!isObj(v)) return v;
  const out: Obj = {};
  for (const [k, x] of Object.entries(v)) {
    out[k] = k === 'base64' && typeof x === 'string' ? (at(x) ?? x) : eachBase64(x, at);
  }
  return out;
}

const content = (e: Obj): Json[] => {
  const m = e.message;
  if (!isObj(m)) return [];
  const c = m.content;
  if (typeof c === 'string') return [{ type: 'text', text: c }];
  return Array.isArray(c) ? c : [];
};

/** A prompt the user wrote (not a tool result, not a meta line). */
export function isClaudePrompt(e: Obj): boolean {
  if (e.type !== 'user' || e.isMeta === true || e.isCompactSummary === true) return false;
  const c = content(e);
  return (
    c.length > 0 && !c.some((b) => isObj(b) && b.type === 'tool_result') && c.some((b) => isObj(b))
  );
}

function parseLine(line: string): Obj | null {
  if (!line.startsWith('{')) return null;
  try {
    const v = JSON.parse(line) as Json;
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
}

/** Claude transcript (JSONL): images and documents first, the rest of each line by what it is. */
export function tallyClaude(text: string, t: Tally): void {
  const toolName = new Map<string, string>();
  let turn = 0;
  for (const line of text.split('\n')) {
    if (!line) continue;
    const size = bytesOf(line) + 1;
    const e = parseLine(line);
    if (!e) {
      t.add('other', size, 'unreadable line', turn || null);
      continue;
    }
    if (isClaudePrompt(e)) turn++;
    const at = turn || null;
    for (const b of content(e)) {
      if (isObj(b) && b.type === 'tool_use' && typeof b.id === 'string') {
        toolName.set(b.id, typeof b.name === 'string' ? b.name : 'tool');
      }
    }
    const resultOf = content(e).find((b) => isObj(b) && b.type === 'tool_result') as
      Obj | undefined;
    const tool =
      resultOf && typeof resultOf.tool_use_id === 'string'
        ? (toolName.get(resultOf.tool_use_id) ?? 'tool')
        : null;

    let blobs = 0;
    eachBlob(e, (o) => {
      const n = bytesOf(JSON.stringify(o));
      blobs += n;
      const label = o.type === 'document' ? 'document' : tool ? `${tool} image` : 'pasted image';
      t.add(o.type === 'document' ? 'attachments' : 'images', n, label, at);
      return undefined;
    });
    eachBase64(e, (s) => {
      blobs += s.length;
      t.add('images', s.length, tool ? `${tool} file` : 'file', at);
      return undefined;
    });
    const rest = Math.max(0, size - blobs);
    if (e.type === 'user') {
      if (tool) t.add('tool_output', rest, tool, at);
      else t.add('user_text', rest, 'your message', at);
    } else if (e.type === 'assistant') {
      const use = content(e).find((b) => isObj(b) && b.type === 'tool_use') as Obj | undefined;
      if (use) t.add('tool_calls', rest, typeof use.name === 'string' ? use.name : 'tool', at);
      else t.add('agent_text', rest, 'agent reply', at);
    } else {
      t.add('other', rest, typeof e.type === 'string' ? e.type : 'meta', at);
    }
  }
}

/** Relay's own event log (`events.ndjson`, one event per line, `k` = its kind). */
export function tallyEvents(text: string, t: Tally): void {
  const toolName = new Map<string, string>();
  let turn = 0;
  for (const line of text.split('\n')) {
    if (!line) continue;
    const size = bytesOf(line) + 1;
    const e = parseLine(line);
    const k = typeof e?.k === 'string' ? e.k : '';
    if (k === 'user') turn++;
    const at = turn || null;
    if (k === 'tool' && typeof e?.id === 'string' && typeof e.name === 'string') {
      toolName.set(e.id, e.name);
    }
    switch (k) {
      case 'tool_done':
        t.add('tool_output', size, (typeof e?.id === 'string' && toolName.get(e.id)) || 'tool', at);
        break;
      case 'tool':
        t.add('tool_calls', size, typeof e?.name === 'string' ? e.name : 'tool', at);
        break;
      case 'text':
      case 'text_delta':
      case 'thinking':
        t.add('agent_text', size, 'agent reply', at);
        break;
      case 'user':
        t.add('user_text', size, 'your message', at);
        break;
      case 'ask':
      case 'ask_done':
        t.add('asks', size, 'question or plan', at);
        break;
      default:
        t.add('other', size, k || 'event', at);
    }
  }
}

export const SLIM_PLACEHOLDER = '[Removed by Relay to save space: an older image or file.]';

export interface SlimText {
  text: string;
  images: number;
  changed: boolean;
}

/**
 * A Claude transcript without the images and documents of every prompt but the last `keep`: each becomes a short
 * text block, so the conversation still reads (and resumes) the same. Lines with nothing to remove stay byte-equal.
 */
export function slimClaude(text: string, keep: number): SlimText {
  const lines = text.split('\n');
  const prompts: number[] = [];
  lines.forEach((l, i) => {
    const e = parseLine(l);
    if (e && isClaudePrompt(e)) prompts.push(i);
  });
  if (prompts.length <= keep) return { text, images: 0, changed: false };
  const cut = prompts[prompts.length - keep]!;
  let images = 0;
  for (let i = 0; i < cut; i++) {
    const line = lines[i]!;
    if (!line.includes('"base64"')) continue;
    const e = parseLine(line);
    if (!e) continue;
    let n = 0;
    let out = eachBlob(e, () => {
      n++;
      return { type: 'text', text: SLIM_PLACEHOLDER };
    });
    out = eachBase64(out, (s) => {
      if (s.length === 0) return undefined;
      n++;
      return '';
    });
    if (n === 0) continue;
    images += n;
    lines[i] = JSON.stringify(out);
  }
  return { text: images > 0 ? lines.join('\n') : text, images, changed: images > 0 };
}

/**
 * The chat-file folders (attachment groups) Slim may remove: referenced only by prompts before the last `keep`
 * (`events.ndjson` names each file's path in the prompt that sent it). A group no prompt names is left alone.
 */
export function oldAttachmentGroups(
  events: string,
  groups: readonly string[],
  keep: number,
): string[] {
  const prompts: string[] = [];
  for (const line of events.split('\n')) {
    const e = parseLine(line);
    if (e?.k === 'user' && typeof e.text === 'string') prompts.push(e.text);
  }
  const recent = prompts.slice(Math.max(0, prompts.length - keep)).join('\n');
  const older = prompts.slice(0, Math.max(0, prompts.length - keep)).join('\n');
  return groups.filter(
    (g) => older.includes(`/attachments/${g}/`) && !recent.includes(`/attachments/${g}/`),
  );
}
