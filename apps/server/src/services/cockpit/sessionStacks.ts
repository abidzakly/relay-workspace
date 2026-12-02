import { randomUUID } from 'node:crypto';
import type { CardStartStatus, ConversationCommand, SessionStackLink } from '@relay/shared';
import { z } from 'zod';
import type { AppDb } from '../../db';
import type { EventBus } from '../../sync/eventBus';
import type { Logger } from '../../util/logger';
import { ActionError } from '../actionError';
import { listCards } from '../notionStore';
import { branchPushed } from './branchPushed';
import type { CockpitHost } from './host';
import type { CockpitSessionService } from './sessionService';
import { openAsks, type AskEvent } from './staleAsks';
import type { CockpitWorkflowService } from './workflow';
import type { WorkspaceService } from './workspaces';

/**
 * "Before a session": a card started ahead of a session that is still planning. The new card's branch comes first;
 * the session is told, may not get its plan approved, and once the new branch is pushed its own branch is rebased
 * onto it. Kept in a settings row (`state.cockpit.sessionStacks`), so a restart picks up where it was.
 */

export const SESSION_STACKS_STATE = 'cockpit.sessionStacks';
const CHECK_MS = 60_000;
const KEEP_DONE_MS = 24 * 60 * 60_000;
/** How long the session's event log may take to replay when looking for its open plan. */
const REPLAY_MS = 1_500;

const StoredSchema = z.array(
  z.object({
    id: z.string(),
    childSessionId: z.string(),
    childCardId: z.string(),
    childTitle: z.string(),
    childWorkspaceId: z.string(),
    parentCardId: z.string(),
    parentTitle: z.string(),
    parentBranch: z.string(),
    /** The workspace the new card started from: its repo says when the branch is pushed. */
    parentWorkspaceId: z.string(),
    state: z.enum(['waiting', 'rebased', 'failed']),
    error: z.string().nullable(),
    createdAt: z.number(),
    updatedAt: z.number(),
  }),
);
type Stored = z.infer<typeof StoredSchema>[number];

export type InsertBeforeInput = Parameters<CockpitWorkflowService['cardStart']>[0] & {
  beforeSessionId: string;
};

export class SessionStacksService {
  private links: Stored[];
  private timer: NodeJS.Timeout | undefined;
  private unwatch: (() => void) | undefined;
  private checking = false;

  constructor(
    private readonly d: {
      store: AppDb;
      state: { load: () => unknown; save: (value: Stored[] | undefined) => void };
      host: CockpitHost;
      sessions: CockpitSessionService;
      workflow: CockpitWorkflowService;
      workspaces: WorkspaceService;
      log: Logger;
      bus?: EventBus;
    },
  ) {
    const parsed = StoredSchema.safeParse(d.state.load() ?? []);
    this.links = parsed.success ? parsed.data : [];
  }

  start(): void {
    this.d.sessions.setApprovalGate((id, cmd) => this.gate(id, cmd));
    this.unwatch = this.d.bus?.on('cockpit.changed', (e) => {
      if (e.what === 'ready') void this.check();
    });
    this.timer = setInterval(() => void this.check(), CHECK_MS);
    this.timer.unref();
    void this.check();
  }

  stop(): void {
    clearInterval(this.timer);
    this.unwatch?.();
  }

  list(): SessionStackLink[] {
    const since = Date.now() - KEEP_DONE_MS;
    return this.links
      .filter((l) => l.state !== 'rebased' || l.updatedAt >= since)
      .map(({ parentWorkspaceId: _p, updatedAt: _u, ...view }) => view);
  }

  /** Starts `cardId` ahead of a session that has not had its plan approved yet. */
  async insertBefore(input: InsertBeforeInput): Promise<{
    link: SessionStackLink;
    sessionId: string | null;
    workspaceId: string;
    status: CardStartStatus | null;
  }> {
    const { beforeSessionId, ...start } = input;
    const target = (await this.d.sessions.list()).find((s) => s.id === beforeSessionId);
    if (!target) throw new ActionError(404, 'session_not_found', 'That session is gone.');
    if (!target.cardId) {
      throw new ActionError(409, 'target_no_card', 'That session was not started from a card.');
    }
    if (target.state === 'exited' && !target.restorable) {
      throw new ActionError(409, 'target_ended', 'That session has ended.');
    }
    if (target.planning !== true) {
      throw new ActionError(
        409,
        'target_executing',
        'That session already runs its approved plan, so a card can no longer go before it.',
      );
    }
    if (target.cardId === start.cardId) {
      throw new ActionError(422, 'invalid_parent', 'A card cannot go before itself.');
    }
    if (this.links.some((l) => l.childSessionId === target.id && l.state !== 'rebased')) {
      throw new ActionError(409, 'already_waiting', 'That session already waits for another card.');
    }
    const cards = listCards(this.d.store);
    const card = cards.find((c) => c.id === start.cardId);
    const child = cards.find((c) => c.id === target.cardId);
    const parentBranch = card?.branchName?.trim();
    if (!card) throw new ActionError(404, 'card_not_found', 'Card not found.');
    if (!parentBranch) {
      throw new ActionError(409, 'no_branch_formula', 'This card has no Branch formula.');
    }
    this.d.workspaces.get(start.workspaceId);

    const res = await this.d.workflow.cardStart({ ...start, worktree: 'auto' });
    const now = Date.now();
    const link: Stored = {
      id: randomUUID(),
      childSessionId: target.id,
      childCardId: target.cardId,
      childTitle: child?.title ?? target.title,
      childWorkspaceId: target.workspaceId,
      parentCardId: card.id,
      parentTitle: card.title,
      parentBranch: res.branch,
      parentWorkspaceId: start.workspaceId,
      state: 'waiting',
      error: null,
      createdAt: now,
      updatedAt: now,
    };
    this.links = [...this.links.filter((l) => l.childSessionId !== target.id), link];
    this.save();
    this.d.log.info({ child: target.id, parent: res.branch }, 'card inserted before a session');
    await this.tell(link, holdText(link)).catch((e: Error) =>
      this.d.log.warn({ id: target.id, err: e.message }, 'telling the session failed'),
    );
    void this.check();
    const { parentWorkspaceId: _p, updatedAt: _u, ...view } = link;
    return {
      link: view,
      sessionId: res.sessionId,
      workspaceId: res.workspaceId,
      status: res.status,
    };
  }

  /** Drops a link: the session is free to go on (or to stay on its old base). */
  remove(id: string): void {
    const before = this.links.length;
    this.links = this.links.filter((l) => l.id !== id);
    if (this.links.length === before) throw new ActionError(404, 'not_found', 'This link is gone.');
    this.save();
  }

  /** Tries a failed rebase again. */
  retry(id: string): SessionStackLink {
    const link = this.links.find((l) => l.id === id);
    if (!link) throw new ActionError(404, 'not_found', 'This link is gone.');
    this.patch(link.id, { state: 'waiting', error: null });
    void this.check();
    const { parentWorkspaceId: _p, updatedAt: _u, ...view } = this.links.find((l) => l.id === id)!;
    return view;
  }

  /** Refuses approving the plan of a session that still waits for (or failed to move onto) the card before it. */
  private async gate(id: string, cmd: ConversationCommand): Promise<void> {
    const link = this.links.find((l) => l.childSessionId === id && l.state !== 'rebased');
    if (!link) return;
    const approving =
      (cmd.type === 'mode' && cmd.mode === 'acceptEdits') ||
      (cmd.type === 'answer' && cmd.allow && (await this.openAsks(id)).get(cmd.id)?.ask === 'plan');
    if (!approving) return;
    throw new ActionError(
      409,
      'waiting_parent',
      link.state === 'failed'
        ? `This branch could not be rebased onto ${link.parentBranch}. Retry it or remove the link in “Waiting to start” first.`
        : `“${link.parentTitle}” comes first. This plan can be approved once ${link.parentBranch} is pushed and this branch is rebased onto it.`,
      { linkId: link.id, parentBranch: link.parentBranch },
    );
  }

  /** Rebases every waiting session whose card-before has been pushed. */
  async check(): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    try {
      const waiting = this.links.filter((l) => l.state === 'waiting');
      if (waiting.length === 0) return;
      const alive = new Set((await this.d.sessions.list()).map((s) => s.id));
      for (const link of waiting) {
        if (!alive.has(link.childSessionId)) {
          this.links = this.links.filter((l) => l.id !== link.id);
          this.save();
          continue;
        }
        if (!this.pushed(link)) continue;
        await this.rebase(link);
      }
    } catch (e) {
      this.d.log.warn({ err: (e as Error).message }, 'session stack check failed');
    } finally {
      this.checking = false;
    }
  }

  private pushed(link: Stored): boolean {
    try {
      const repoId = this.d.workspaces.get(link.parentWorkspaceId).repoId;
      return !!repoId && branchPushed(this.d.store, repoId, link.parentBranch);
    } catch {
      return false;
    }
  }

  private async rebase(link: Stored): Promise<void> {
    let error: string | null = null;
    try {
      if (!this.d.host.wsRebaseOnto) {
        error = 'The Relay host agent on this computer is too old to rebase. Update it.';
      } else {
        const res = await this.d.host.wsRebaseOnto(
          this.d.workspaces.ref(link.childWorkspaceId),
          link.parentBranch,
        );
        if (!res.ok) {
          error = res.conflicts.length
            ? `${res.message} Conflicting files: ${res.conflicts.slice(0, 10).join(', ')}.`
            : res.message;
        }
      }
    } catch (e) {
      error = (e as Error).message;
    }
    this.patch(link.id, error ? { state: 'failed', error } : { state: 'rebased', error: null });
    this.d.log.info({ child: link.childSessionId, ok: !error }, 'session rebased onto card before');
    await this.tell(link, error ? failedText(link, error) : rebasedText(link)).catch((e: Error) =>
      this.d.log.warn({ id: link.childSessionId, err: e.message }, 'telling the session failed'),
    );
  }

  /**
   * Gives the session a message. A plan waiting for approval is answered with it ("revise"), so no engine stays blocked
   * on the open plan; otherwise it is a normal prompt.
   */
  private async tell(link: Stored, text: string): Promise<void> {
    const id = link.childSessionId;
    const plan = [...(await this.openAsks(id)).values()].find((a) => a.ask === 'plan');
    if (plan) {
      const cmd: ConversationCommand = { type: 'answer', id: plan.id, allow: false, message: text };
      await this.d.host.sessionInput(id, JSON.stringify(cmd));
    } else {
      await this.d.sessions.prompt(id, text);
    }
  }

  /** The session's asks still open, read from its replayed event log. */
  private async openAsks(id: string): Promise<Map<string, AskEvent>> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), REPLAY_MS);
    let text = '';
    try {
      await this.d.host.sessionAttach(
        id,
        0,
        (e) => {
          if (e.t === 'data') text += e.data;
        },
        abort.signal,
      );
    } catch {
      /* aborted on purpose, or the session is gone */
    } finally {
      clearTimeout(timer);
    }
    return openAsks(text);
  }

  private patch(id: string, p: Partial<Pick<Stored, 'state' | 'error'>>): void {
    this.links = this.links.map((l) => (l.id === id ? { ...l, ...p, updatedAt: Date.now() } : l));
    this.save();
  }

  private save(): void {
    const since = Date.now() - KEEP_DONE_MS;
    this.links = this.links.filter((l) => l.state !== 'rebased' || l.updatedAt >= since);
    this.d.state.save(this.links.length > 0 ? this.links : undefined);
    try {
      this.d.bus?.emit({ type: 'cockpit.changed', what: 'queue' });
    } catch {
      /* cosmetic */
    }
  }
}

function holdText(l: Stored): string {
  return [
    `Change of order: the card "${l.parentTitle}" was just started before this one, on branch ${l.parentBranch}. Its work comes first.`,
    `Do not execute anything and do not edit files yet. When ${l.parentBranch} is pushed, Relay rebases this branch onto origin/${l.parentBranch} and tells you.`,
    `From then on, build on top of that work instead of redoing it. The MR will target ${l.parentBranch}.`,
    'Until then, keep planning with this in mind and adjust the plan where it overlaps.',
  ].join('\n');
}

function rebasedText(l: Stored): string {
  return [
    `"${l.parentTitle}" is pushed. Relay rebased this branch onto origin/${l.parentBranch}, so its work is in this branch now.`,
    `Build on top of it; do not redo or revert it. The MR will target ${l.parentBranch}.`,
    'Check your plan against the new code and update it if needed. Go on once the user approves the plan.',
  ].join('\n');
}

function failedText(l: Stored, error: string): string {
  return [
    `"${l.parentTitle}" is pushed, but Relay could not rebase this branch onto origin/${l.parentBranch}: ${error}`,
    'Do not execute yet. Tell the user; they can retry it from "Waiting to start" or rebase by hand.',
  ].join('\n');
}
