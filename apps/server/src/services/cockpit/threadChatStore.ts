import {
  ThreadChatStateSchema,
  type ChatFileRef,
  type ExplainThreadResult,
  type ThreadChatState,
  type ThreadChatTurn,
} from '@relay/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { AppDb } from '../../db';
import { mrs } from '../../db/schema';

/**
 * The saved "Ask AI" conversation of each reviewer thread, so reopening the panel (or reloading) shows the same
 * answers instead of asking the AI again. Kept as `state.*` settings rows (no migration): one row per thread plus an
 * index row. A conversation is dropped 14 days after its MR was merged or closed, when its MR leaves the cache, or
 * when more than `KEEP_MAX` threads are saved (oldest first).
 */

export const THREAD_CHAT_KEEP_AFTER_DONE_MS = 14 * 24 * 60 * 60_000;
export const THREAD_CHAT_SWEEP_MS = 15 * 60_000;
const KEEP_MAX = 300;
const TURNS_MAX = 40;
const TEXT_MAX = 20_000;
const INDEX = 'threadChat.index';

interface IndexEntry {
  repoId: string;
  iid: number;
  discussionId: string;
  at: number;
}

export interface ThreadChatStateStore {
  getState<T>(name: string): T | undefined;
  setState(name: string, value: unknown): void;
}

export interface ThreadKey {
  repoId: string;
  iid: number;
  discussionId: string;
}

const rowName = (k: ThreadKey) => `threadChat.${k.repoId}.${k.iid}.${k.discussionId}`;
const same = (a: ThreadKey, b: ThreadKey) =>
  a.repoId === b.repoId && a.iid === b.iid && a.discussionId === b.discussionId;

export class ThreadChatStore {
  constructor(private readonly d: { state: ThreadChatStateStore; db: AppDb; now?: () => number }) {}

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  /** The saved conversation, or null (none, unreadable, or its MR finished more than 14 days ago). */
  get(k: ThreadKey): ThreadChatState | null {
    const parsed = ThreadChatStateSchema.safeParse(this.d.state.getState(rowName(k)));
    if (!parsed.success) return null;
    if (this.expired([{ repoId: k.repoId, iid: k.iid }]).size > 0) {
      this.remove([k]);
      return null;
    }
    return parsed.data;
  }

  /** A new first explanation: follow-ups made on the old one go with it. */
  saveExplanation(k: ThreadKey, explanation: ExplainThreadResult): ThreadChatState {
    return this.put(k, { explanation, turns: [], updatedAt: this.now() });
  }

  /** Keeps the first `keep` turns, then adds the question and its answer (a regenerate drops what came after). */
  saveTurn(
    k: ThreadKey,
    keep: number,
    question: string,
    askedAt: number,
    answer: Extract<ThreadChatTurn, { role: 'assistant' }>,
    files?: readonly ChatFileRef[],
  ): ThreadChatState {
    const cur = this.get(k);
    const turns: ThreadChatTurn[] = [
      ...(cur?.turns ?? []).slice(0, Math.max(0, keep)),
      {
        role: 'user',
        text: question,
        at: askedAt,
        ...(files?.length ? { files: [...files] } : {}),
      },
      answer,
    ];
    return this.put(k, {
      explanation: cur?.explanation ?? null,
      turns: turns.slice(-TURNS_MAX).map((t) => ({ ...t, text: t.text.slice(0, TEXT_MAX) })),
      updatedAt: this.now(),
    });
  }

  /** The ids of every file a saved conversation still holds (kept by the chat-file sweep). */
  fileIds(): Set<string> {
    const out = new Set<string>();
    for (const e of this.index()) {
      const parsed = ThreadChatStateSchema.safeParse(this.d.state.getState(rowName(e)));
      if (!parsed.success) continue;
      for (const t of parsed.data.turns) {
        if (t.role === 'user') for (const f of t.files ?? []) out.add(f.id);
      }
    }
    return out;
  }

  /** Drops the conversations of MRs merged or closed more than 14 days ago, or gone from the cache. */
  sweep(): number {
    const index = this.index();
    if (index.length === 0) return 0;
    const gone = this.expired(index);
    const drop = index.filter((e) => gone.has(`${e.repoId}\n${e.iid}`));
    if (drop.length > 0) this.remove(drop);
    return drop.length;
  }

  private put(k: ThreadKey, s: ThreadChatState): ThreadChatState {
    this.d.state.setState(rowName(k), s);
    const index = [
      { repoId: k.repoId, iid: k.iid, discussionId: k.discussionId, at: s.updatedAt },
      ...this.index().filter((e) => !same(e, k)),
    ];
    for (const old of index.slice(KEEP_MAX)) this.d.state.setState(rowName(old), undefined);
    this.d.state.setState(INDEX, index.slice(0, KEEP_MAX));
    return s;
  }

  private remove(keys: readonly ThreadKey[]): void {
    for (const k of keys) this.d.state.setState(rowName(k), undefined);
    this.d.state.setState(
      INDEX,
      this.index().filter((e) => !keys.some((k) => same(e, k))),
    );
  }

  private index(): IndexEntry[] {
    const v = this.d.state.getState<unknown>(INDEX);
    return Array.isArray(v) ? (v as IndexEntry[]) : [];
  }

  /** `repoId\niid` of the given MRs whose saved chats are due to go. */
  private expired(list: readonly { repoId: string; iid: number }[]): Set<string> {
    const out = new Set<string>();
    const cutoff = this.now() - THREAD_CHAT_KEEP_AFTER_DONE_MS;
    const byRepo = new Map<string, Set<number>>();
    for (const e of list) {
      const s = byRepo.get(e.repoId) ?? new Set<number>();
      s.add(e.iid);
      byRepo.set(e.repoId, s);
    }
    for (const [repoId, iids] of byRepo) {
      const rows = this.d.db.db
        .select({
          iid: mrs.iid,
          state: mrs.state,
          mergedAt: mrs.mergedAt,
          updatedAt: mrs.updatedAt,
        })
        .from(mrs)
        .where(and(eq(mrs.repoId, repoId), inArray(mrs.iid, [...iids])))
        .all();
      const found = new Map(rows.map((r) => [r.iid, r]));
      for (const iid of iids) {
        const r = found.get(iid);
        const finishedAt =
          r?.state === 'merged'
            ? (r.mergedAt ?? r.updatedAt)
            : r?.state === 'closed'
              ? r.updatedAt
              : null;
        if (!r || (finishedAt !== null && finishedAt < cutoff)) out.add(`${repoId}\n${iid}`);
      }
    }
    return out;
  }
}
