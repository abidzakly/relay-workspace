import { useEffect, useMemo, useReducer, useState } from 'react';
import {
  activePath,
  buildBranches,
  type AgentKind,
  type CockpitSession,
  type ConversationEvent,
  type ConversationMode,
  type PathTurn,
  type SessionAgentRef,
  type TaskItem,
} from '@relay/shared';

/**
 * An agent session (Claude or Cursor) as a document. The session stream carries one `ConversationEvent` JSON per line; this folds them
 * into what the page shows. The fold is pure, so a replay after a reconnect ends up in the same place.
 */

export interface DocTool {
  id: string;
  name: string;
  summary: string;
  state: 'running' | 'ok' | 'error';
  output: string | null;
}

export type DocAsk = Extract<ConversationEvent, { k: 'ask' }> & {
  outcome: Extract<ConversationEvent, { k: 'ask_done' }>['outcome'] | null;
  /** A question's answers, by question text, once answered. */
  answers?: Record<string, string>;
};

/** `at`: when the item started (the stamp of its first event); absent for lines saved before stamps existed. */
export type DocItem = DocItemBody & { at?: number };

/**
 * Who wrote a turn's last reply, set when the turn ends. `agent`: the agent and account from the transcript; null when
 * no handoff happened since (the session's own agent and account answered). `effort`: only when Relay set one.
 */
export interface DocReplyBy {
  agent: SessionAgentRef | null;
  model: string | null;
  effort?: string;
  /** When the turn ended. */
  at?: number;
}

type DocItemBody =
  | { kind: 'user'; text: string }
  | { kind: 'text'; text: string; by?: DocReplyBy }
  | { kind: 'tools'; tools: DocTool[] }
  | { kind: 'ask'; ask: DocAsk }
  | { kind: 'notice'; level: 'info' | 'error'; text: string }
  | { kind: 'fallback'; agent: AgentKind; from: string; to: string; reason: string }
  | { kind: 'limit'; limit: Extract<ConversationEvent, { k: 'limit' }> }
  | { kind: 'handoff'; handoff: Extract<ConversationEvent, { k: 'handoff' }> };

export interface ConversationDoc {
  items: DocItem[];
  mode: ConversationMode;
  /** The model the session runs on; null until the server reports one. */
  model: string | null;
  /** The effort Relay set for the session (the exec switch); null = the agent's own default. */
  effort: string | null;
  /** The agent and account answering, from the last handoff; null before any (the session's own). */
  agent: SessionAgentRef | null;
  /**
   * The last message's turn has ended (done, stopped or failed). Known the moment it happens, while the session list
   * may still say "running" for a few seconds.
   */
  settled: boolean;
  /** The agent's latest task checklist; null until it writes one (or after it cleared it). */
  tasks: TaskItem[] | null;
  /** How full the context window is (tokens); null until the session reports it. */
  context: { used: number; window: number; estimated: boolean } | null;
  /** Chat mode refused a change the agent tried; null after the mode changes or the next prompt. */
  refused: { tool: string; summary: string } | null;
}

export const EMPTY_DOC: ConversationDoc = {
  items: [],
  mode: 'plan',
  model: null,
  effort: null,
  agent: null,
  settled: true,
  tasks: null,
  context: null,
  refused: null,
};

function replaceTool(items: DocItem[], id: string, patch: (t: DocTool) => DocTool): DocItem[] {
  return items.map((it) =>
    it.kind === 'tools' && it.tools.some((t) => t.id === id)
      ? { ...it, tools: it.tools.map((t) => (t.id === id ? patch(t) : t)) }
      : it,
  );
}

const TURN_NOTICE = { stopped: 'Stopped.', failed: 'The agent stopped because of an error.' };

/** The turn's last reply (since the last user message), stamped with who wrote it. */
function stampReply(doc: ConversationDoc, at: number | undefined): ConversationDoc {
  const { items } = doc;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]!;
    if (it.kind === 'user') return doc;
    if (it.kind !== 'text') continue;
    const by: DocReplyBy = {
      agent: doc.agent,
      model: doc.model,
      ...(doc.effort ? { effort: doc.effort } : {}),
      ...(at != null ? { at } : it.at != null ? { at: it.at } : {}),
    };
    return { ...doc, items: items.map((x, j) => (j === i ? { ...it, by } : x)) };
  }
  return doc;
}

/** The first handoff names who answered before it: the replies stamped without an agent get it. */
function backfillAgent(items: DocItem[], from: SessionAgentRef): DocItem[] {
  return items.map((it) =>
    it.kind === 'text' && it.by && !it.by.agent ? { ...it, by: { ...it.by, agent: from } } : it,
  );
}

export function foldEvent(doc: ConversationDoc, e: ConversationEvent): ConversationDoc {
  let next = foldBody(doc, e);
  if (e.k === 'turn') next = stampReply(next, e.at);
  if (e.k === 'user' && next.settled) next = { ...next, settled: false };
  if (e.k === 'turn' && !next.settled) next = { ...next, settled: true };
  // A new item takes the time of the event that started it; later chunks and tools keep that time.
  if (e.at == null || next.items.length <= doc.items.length) return next;
  const last = next.items.at(-1)!;
  return { ...next, items: [...next.items.slice(0, -1), { ...last, at: e.at }] };
}

function foldBody(doc: ConversationDoc, e: ConversationEvent): ConversationDoc {
  const { items } = doc;
  switch (e.k) {
    case 'user':
      return { ...doc, refused: null, items: [...items, { kind: 'user', text: e.text }] };
    case 'text':
      return { ...doc, items: [...items, { kind: 'text', text: e.text }] };
    case 'text_delta': {
      const last = items.at(-1);
      return last?.kind === 'text'
        ? { ...doc, items: [...items.slice(0, -1), { ...last, text: last.text + e.text }] }
        : { ...doc, items: [...items, { kind: 'text', text: e.text }] };
    }
    case 'tool': {
      const tool: DocTool = {
        id: e.id,
        name: e.name,
        summary: e.summary,
        state: 'running',
        output: null,
      };
      const last = items.at(-1);
      // Consecutive tool calls are one quiet line, not a wall of rows.
      return last?.kind === 'tools'
        ? {
            ...doc,
            items: [...items.slice(0, -1), { ...last, tools: [...last.tools, tool] }],
          }
        : { ...doc, items: [...items, { kind: 'tools', tools: [tool] }] };
    }
    case 'tool_done':
      return {
        ...doc,
        items: replaceTool(items, e.id, (t) => ({
          ...t,
          state: e.ok ? 'ok' : 'error',
          output: e.output ?? null,
        })),
      };
    case 'ask':
      return { ...doc, items: [...items, { kind: 'ask', ask: { ...e, outcome: null } }] };
    case 'ask_done':
      return {
        ...doc,
        items: items.map((it) =>
          it.kind === 'ask' && it.ask.id === e.id
            ? {
                ...it,
                ask: {
                  ...it.ask,
                  outcome: e.outcome,
                  ...(e.answers ? { answers: e.answers } : {}),
                },
              }
            : it,
        ),
      };
    case 'turn':
      if (e.outcome === 'done') return doc;
      return {
        ...doc,
        items: [
          ...items,
          {
            kind: 'notice',
            level: e.outcome === 'failed' ? 'error' : 'info',
            text: e.message ?? TURN_NOTICE[e.outcome],
          },
        ],
      };
    case 'notice':
      return { ...doc, items: [...items, { kind: 'notice', level: e.level, text: e.text }] };
    case 'mode':
      return { ...doc, mode: e.mode, refused: null };
    case 'refused':
      return { ...doc, refused: { tool: e.tool, summary: e.summary } };
    case 'model':
      // A model event without an effort keeps the one set before (a picker change keeps the CLI's effort flag).
      return { ...doc, model: e.model, ...(e.effort ? { effort: e.effort } : {}) };
    case 'tasks':
      return { ...doc, tasks: e.items.length > 0 ? e.items : null };
    case 'model_fallback':
      return {
        ...doc,
        items: [
          ...items,
          { kind: 'fallback', agent: e.engine, from: e.from, to: e.to, reason: e.reason },
        ],
      };
    case 'limit':
      return { ...doc, items: [...items, { kind: 'limit', limit: e }] };
    case 'handoff':
      return {
        ...doc,
        agent: e.to,
        // A new agent or account starts on its own effort.
        effort: null,
        items: [
          ...(doc.agent ? items : backfillAgent(items, e.from)),
          { kind: 'handoff', handoff: e },
        ],
      };
    case 'context':
      return { ...doc, context: { used: e.used, window: e.window, estimated: e.estimated } };
    // Prompt versions: read from the whole log (`viewOf`), nothing to show by themselves.
    case 'branch':
    case 'thread':
    case 'checkpoint':
      return doc;
  }
}

/** Splits stream text into events; what follows the last newline waits for the next chunk. Exported for tests. */
export function splitEvents(buffer: string): { events: ConversationEvent[]; rest: string } {
  const lines = buffer.split('\n');
  const rest = lines.pop() ?? '';
  const events: ConversationEvent[] = [];
  for (const line of lines) {
    if (!line) continue;
    try {
      events.push(JSON.parse(line) as ConversationEvent);
    } catch {
      /* the cut-off first line of a replay */
    }
  }
  return { events, rest };
}

type Action = { t: 'events'; events: ConversationEvent[] } | { t: 'reset' };

interface StreamState {
  /** The whole log folded as it came: what is shown while no prompt was edited. */
  doc: ConversationDoc;
  /** The log itself as it arrived, chunk by chunk (cheap to grow), for prompt versions. */
  chunks: ConversationEvent[][];
  /** Any `branch` event: the page shows the version path instead of the whole log. */
  branched: boolean;
  /** The start of the log is gone: turn numbers would not match the host's, so no edits. */
  truncated: boolean;
}

const EMPTY_STREAM: StreamState = { doc: EMPTY_DOC, chunks: [], branched: false, truncated: false };

function reduce(st: StreamState, a: Action): StreamState {
  if (a.t === 'events') {
    return {
      ...st,
      doc: a.events.reduce(foldEvent, st.doc),
      chunks: [...st.chunks, a.events],
      branched: st.branched || a.events.some((e) => e.k === 'branch'),
    };
  }
  return {
    doc: {
      ...EMPTY_DOC,
      items: [
        {
          kind: 'notice',
          level: 'info',
          text: 'The earliest part of this session is no longer available.',
        },
      ],
    },
    chunks: [],
    branched: false,
    truncated: true,
  };
}

/** Prompt versions of what is shown: one entry per user message, in order; `afterSwitch` until the next message. */
export interface ConversationVersions {
  turns: PathTurn[];
  afterSwitch: boolean;
  /** Edits are possible (the whole log is here). */
  editable: boolean;
}

/** The doc and prompt versions shown: the whole log, or once a prompt was edited, the path of the versions picked. */
export function viewOf(st: StreamState): { doc: ConversationDoc; versions: ConversationVersions } {
  if (!st.branched) {
    const turns = st.doc.items
      .filter((it) => it.kind === 'user')
      .map(() => ({ version: 1, of: 1, start: null }));
    return { doc: st.doc, versions: { turns, afterSwitch: false, editable: !st.truncated } };
  }
  const tree = buildBranches(st.chunks.flat());
  const path = activePath(tree);
  const shown = path.events.reduce(foldEvent, EMPTY_DOC);
  return {
    // Mode, model and context fill are the session's now, whichever version is shown.
    doc: { ...st.doc, items: shown.items, settled: shown.settled, tasks: shown.tasks },
    versions: { turns: path.turns, afterSwitch: tree.afterSwitch, editable: !st.truncated },
  };
}

/**
 * `connecting`: the history has not arrived yet (nothing on screen means "loading", not "empty"). `live`: the history
 * is complete and new events follow. `retrying`: the connection dropped after it was live; what is shown stays.
 */
export type ConversationPhase = 'connecting' | 'live' | 'retrying';

export interface ConversationStream {
  doc: ConversationDoc;
  versions: ConversationVersions;
  phase: ConversationPhase;
  /** The session as the stream last reported it: fresher than the session list (which polls). */
  session: CockpitSession | null;
}

/** A hidden tab gives its stream back after this long, so other tabs are not starved of connections. */
const HIDDEN_CLOSE_MS = 20_000;

/** Follows a session's stream from the start; after a dropped connection it resumes from the last offset. */
export function useConversation(sessionId: string): ConversationStream {
  const [stream, dispatch] = useReducer(reduce, EMPTY_STREAM);
  const { doc, versions } = useMemo(() => viewOf(stream), [stream]);
  const [phase, setPhase] = useState<ConversationPhase>('connecting');
  const [session, setSession] = useState<CockpitSession | null>(null);
  useEffect(() => {
    let offset = 0;
    let buffer = '';
    let ended = false;
    let live = false;
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let hiddenClose: ReturnType<typeof setTimeout> | null = null;
    const markLive = () => {
      live = true;
      setPhase('live');
    };
    const connect = () => {
      if (retry) clearTimeout(retry);
      retry = null;
      source?.close();
      source = new EventSource(
        `/api/cockpit/sessions/${encodeURIComponent(sessionId)}/stream?since=${offset}`,
      );
      source.addEventListener('out', (ev) => {
        const m = JSON.parse((ev as MessageEvent<string>).data) as { data: string; offset: number };
        const data = m.data.slice(Math.max(0, offset - m.offset));
        offset = Math.max(offset, m.offset + m.data.length);
        const { events, rest } = splitEvents(buffer + data);
        buffer = rest;
        if (events.length > 0) dispatch({ t: 'events', events });
      });
      source.addEventListener('reset', (ev) => {
        offset = (JSON.parse((ev as MessageEvent<string>).data) as { offset: number }).offset;
        buffer = '';
        dispatch({ t: 'reset' });
      });
      // The host sends the session's state right after the replay: from here on the history is complete.
      source.addEventListener('state', (ev) => {
        const m = JSON.parse((ev as MessageEvent<string>).data) as { session: CockpitSession };
        setSession(m.session);
        markLive();
      });
      source.addEventListener('exit', () => {
        ended = true;
        source?.close();
        markLive();
      });
      source.onerror = () => {
        if (ended || source?.readyState !== EventSource.CLOSED) return;
        if (live) setPhase('retrying');
        retry = setTimeout(connect, 1_500);
      };
    };
    connect();
    const onVisible = () => {
      if (ended) return;
      if (document.visibilityState === 'hidden') {
        hiddenClose ??= setTimeout(() => {
          hiddenClose = null;
          if (retry) clearTimeout(retry);
          retry = null;
          source?.close();
          source = null;
        }, HIDDEN_CLOSE_MS);
        return;
      }
      if (hiddenClose) {
        // Back before the stream was given up: it is still open.
        clearTimeout(hiddenClose);
        hiddenClose = null;
        if (source && source.readyState !== EventSource.CLOSED) return;
      }
      connect();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      ended = true;
      if (retry) clearTimeout(retry);
      if (hiddenClose) clearTimeout(hiddenClose);
      source?.close();
    };
  }, [sessionId]);
  return { doc, versions, phase, session };
}
