import { and, eq } from 'drizzle-orm';
import { ActionError } from './actionError';
import { mrs } from '../db/schema';
import type { AppDb } from '../db';
import type { AuditWriter } from '../audit/auditLog';
import type { ConfigStore } from '../config/store';
import type { EventBus } from '../sync/eventBus';
import type { Logger } from '../util/logger';
import type { CockpitHost } from './cockpit/host';
import type { RestackLink, RestackResult } from './cockpit/restackOps';
import type { RestackManualOp, RestackManualState } from './cockpit/restackManualOps';
import type { WorkspaceService } from './cockpit/workspaces';
import { guardedWrite, type DryRunSource } from './dryRun';
import {
  getRestackState,
  onMrHeadMoved,
  repoStackMembers,
  setRestackState,
  type StackMember,
} from './mrStack';

/**
 * Restack: after a parent MR gets new pushes (a review fix), its stacked children still carry the parent's OLD head.
 * They are moved onto the new head (`restackOps.ts`, run where the repo's workspace is) and force-pushed with a lease.
 *
 *  - manual: the Restack button (`POST /api/mrs/:repo/:iid/restack`, `iid` = the parent).
 *  - auto: a head move seen by the MR sync, debounced. Only when the user switched it on in Settings (that switch is
 *    the confirmation: external writes are never automatic otherwise), the parent only got NEW commits (no
 *    force-push), and every child to move is the user's own MR.
 *
 * A conflict, a missing workspace or an older host agent leave the child "restack needed" (the gate keeps blocking).
 */

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** A manual restack step as the page sends it: the server fills in the branch, and for `start` where it moves. */
export type ManualAction =
  Exclude<DistributiveOmit<RestackManualOp, 'branch'>, { action: 'start' }> | { action: 'start' };

export const AUTO_RESTACK_STATE = 'mrs.autoRestack';
const DEBOUNCE_MS = 30_000;

export interface StackRestackDeps {
  store: AppDb;
  config: ConfigStore;
  host: CockpitHost;
  workspaces: Pick<WorkspaceService, 'forRepo' | 'ref'>;
  audit: AuditWriter;
  dryRun: DryRunSource;
  log: Logger;
  bus?: EventBus;
  /** Re-reads the MRs from GitLab after a push (inbox, gate and stack agree). */
  resync: (repoId: string, iids: number[]) => Promise<void>;
  now?: () => number;
}

export interface RestackPlan {
  /** The open parent; null when it was merged (the children move onto the target branch). */
  parent: StackMember | null;
  /** The branch the children move onto: the parent's, or the target branch once the parent merged. */
  onto: string;
  /** Children (and their descendants) to move, in stack order. */
  members: StackMember[];
  links: RestackLink[];
}

export type RestackOutcome =
  | {
      status: 'done';
      dryRun: boolean;
      restacked: { iid: number; branch: string; oldHead: string; newHead: string }[];
    }
  | { status: 'nothing' }
  | {
      status: 'conflict';
      iid: number | null;
      branch: string;
      conflicts: string[];
      commit: { sha: string; subject: string } | null;
      analysis: { errors: string[] } | null;
      message: string;
    };

/**
 * The moved children of `parentIid` and everything stacked on them, parent first. Pure over the members. When the
 * parent was merged (it is no longer among the open members), its children move onto their target branch.
 */
export function planRestack(all: readonly StackMember[], parentIid: number): RestackPlan | null {
  const parent = all.find((m) => m.iid === parentIid) ?? null;
  const first = all.filter((m) => m.parentIid === parentIid && m.parentMoved);
  const merged = !parent;
  const onto = parent ? parent.branch : (first[0]?.targetBranch ?? null);
  if (!onto) return null;
  const members: StackMember[] = [];
  const links: RestackLink[] = [];
  const queue = merged ? first.filter((m) => m.parentMerged && m.targetBranch === onto) : first;
  const top = new Set(queue.map((m) => m.iid));
  while (queue.length) {
    const m = queue.shift()!;
    if (members.some((x) => x.iid === m.iid) || !m.parentBranch || !m.parentBaseSha) continue;
    members.push(m);
    const on = merged && top.has(m.iid) ? onto : m.parentBranch;
    links.push({ branch: m.branch, on, oldBase: m.parentBaseSha });
    queue.push(...all.filter((c) => c.parentIid === m.iid && !c.parentMerged));
  }
  return members.length ? { parent, onto, members, links } : null;
}

export class StackRestackService {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly running = new Set<string>();
  private stop: (() => void) | null = null;

  constructor(private readonly d: StackRestackDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  autoEnabled(): boolean {
    return this.d.config.getState<boolean>(AUTO_RESTACK_STATE) === true;
  }

  setAutoEnabled(on: boolean): void {
    this.d.config.setState(AUTO_RESTACK_STATE, on);
  }

  /** Starts listening to head moves from the MR sync. */
  watch(): () => void {
    this.stop ??= onMrHeadMoved((e) => this.onHeadMoved(e));
    return () => {
      this.stop?.();
      this.stop = null;
      for (const t of this.timers.values()) clearTimeout(t);
      this.timers.clear();
    };
  }

  private changed(repoId: string, iids: number[]): void {
    try {
      this.d.bus?.emit({ type: 'mrs.changed', repoId, iids });
    } catch {
      /* cosmetic */
    }
  }

  private mark(
    repoId: string,
    iids: number[],
    state: 'pending' | 'running' | 'conflict' | 'failed' | null,
    message: string | null = null,
    conflicts: string[] = [],
    extra: {
      commit?: { sha: string; subject: string } | null;
      analysis?: { errors: string[] } | null;
      blockedBy?: number | null;
    } = {},
  ): void {
    for (const iid of iids) {
      setRestackState(
        repoId,
        iid,
        state ? { state, message, conflicts, at: this.now(), ...extra } : null,
      );
    }
    this.changed(repoId, iids);
  }

  private onHeadMoved(e: { repoId: string; iid: number; oldHead: string; newHead: string }): void {
    const plan = planRestack(repoStackMembers(this.d.store, e.repoId), e.iid);
    if (!plan) return;
    const iids = plan.members.map((m) => m.iid);
    if (!this.autoEnabled()) {
      this.changed(e.repoId, iids);
      return;
    }
    // Auto only when the parent got NEW commits on top (its old head is still in its history).
    const ff = (plan.parent?.commits ?? []).some(
      (c) => c.toLowerCase() === e.oldHead.toLowerCase(),
    );
    const me = new Set(this.d.config.myUsernames());
    const allMine = plan.members.every((m) => !!m.author && me.has(m.author.toLowerCase()));
    if (!ff || !allMine) {
      this.mark(
        e.repoId,
        iids,
        'failed',
        !ff
          ? 'The parent was rewritten (force-push), so Relay did not restack automatically.'
          : 'A child MR is not yours, so Relay did not restack automatically.',
      );
      return;
    }
    const key = `${e.repoId}!${e.iid}`;
    clearTimeout(this.timers.get(key));
    this.mark(e.repoId, iids, 'pending');
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        void this.restack(e.repoId, e.iid, 'auto').catch((err: unknown) =>
          this.d.log.warn(
            { repo: e.repoId, iid: e.iid, err: (err as Error).message },
            'auto restack failed',
          ),
        );
      }, DEBOUNCE_MS),
    );
  }

  /** Moves the moved children of `parentIid` onto its new head. `mode` = who asked (the audit actor). */
  async restack(
    repoId: string,
    parentIid: number,
    mode: 'auto' | 'manual',
  ): Promise<RestackOutcome> {
    const plan = planRestack(repoStackMembers(this.d.store, repoId), parentIid);
    if (!plan) return { status: 'nothing' };
    const iids = plan.members.map((m) => m.iid);
    const key = `${repoId}!${parentIid}`;
    if (this.running.has(key)) {
      throw new ActionError(409, 'restack_running', 'A restack of this stack is already running.');
    }
    const wsId = this.d.workspaces.forRepo(repoId);
    if (!wsId) {
      this.mark(repoId, iids, 'failed', 'No Cockpit workspace has this repository.');
      throw new ActionError(
        409,
        'no_workspace',
        'No Cockpit workspace has this repository: add one, then restack.',
      );
    }
    if (!this.d.host.wsRestackChildren) {
      this.mark(repoId, iids, 'failed', 'The host agent is too old to restack: update it.');
      throw new ActionError(
        409,
        'host_outdated',
        'The host agent is too old to restack: update it.',
      );
    }
    this.running.add(key);
    this.mark(repoId, iids, 'running');
    try {
      const out = await guardedWrite<RestackResult>(
        { dryRun: this.d.dryRun, audit: this.d.audit, log: this.d.log },
        {
          actor: mode === 'auto' ? 'system' : 'user',
          action: 'mr.restack',
          targetType: 'mr',
          targetId: `${repoId}!${parentIid}`,
          // Manual: the click. Auto: the user's Settings switch, which says it force-pushes the children.
          confirmed: true,
          before: {
            parent: plan.onto,
            children: plan.members.map((m) => ({ iid: m.iid, branch: m.branch, head: m.headSha })),
          },
          after: { mode },
          afterResult: (r) =>
            r.ok
              ? {
                  mode,
                  parentHead: r.parentHead,
                  restacked: r.restacked,
                  backupRefs: r.restacked.map((x) => `refs/cockpit/pre-restack/${x.branch}`),
                }
              : {
                  mode,
                  conflict: r.branch,
                  conflicts: r.conflicts,
                  analyzerErrors: r.analysis?.errors.length ?? 0,
                },
          run: () =>
            this.d.host.wsRestackChildren!(this.d.workspaces.ref(wsId), {
              parent: plan.onto,
              links: plan.links,
            }),
        },
      );
      if (out.dryRun) {
        this.mark(repoId, iids, null);
        return { status: 'done', dryRun: true, restacked: [] };
      }
      const r = out.result;
      if (!r.ok) {
        const conflictIid = plan.members.find((m) => m.branch === r.branch)?.iid ?? null;
        // The conflict is on one MR; every other one of this restack was not pushed and waits for it.
        this.mark(
          repoId,
          iids.filter((x) => x !== conflictIid),
          'failed',
          r.message,
          [],
          { blockedBy: conflictIid },
        );
        if (conflictIid !== null) {
          this.mark(repoId, [conflictIid], 'conflict', r.message, r.conflicts, {
            commit: r.commit ?? null,
            analysis: r.analysis ?? null,
          });
        }
        this.d.log.info(
          { repo: repoId, iid: conflictIid, analyze: !!r.analysis },
          r.analysis ? 'restack stopped on analyzer errors' : 'restack stopped on a conflict',
        );
        return {
          status: 'conflict',
          iid: conflictIid,
          branch: r.branch,
          conflicts: r.conflicts,
          commit: r.commit ?? null,
          analysis: r.analysis ?? null,
          message: r.message,
        };
      }
      this.mark(repoId, iids, null);
      await this.d.resync(repoId, iids).catch(() => undefined);
      this.changed(repoId, [parentIid, ...iids]);
      return {
        status: 'done',
        dryRun: false,
        restacked: r.restacked.map((x) => ({
          iid: plan.members.find((m) => m.branch === x.branch)?.iid ?? 0,
          branch: x.branch,
          oldHead: x.oldHead,
          newHead: x.newHead,
        })),
      };
    } catch (e) {
      if (!(e instanceof ActionError)) {
        this.mark(repoId, iids, 'failed', (e as Error).message.slice(0, 300));
      }
      throw e;
    } finally {
      this.running.delete(key);
    }
  }

  /** Where child `iid` must move: onto its parent's branch, or the target branch once that parent merged. */
  private childLink(repoId: string, iid: number) {
    const all = repoStackMembers(this.d.store, repoId);
    const child = all.find((m) => m.iid === iid);
    if (!child || !child.parentMoved || !child.parentBranch || !child.parentBaseSha) return null;
    return {
      child,
      onto: child.parentMerged ? child.targetBranch : child.parentBranch,
      oldBase: child.parentBaseSha,
      grandchildren: all.filter((m) => m.parentIid === iid),
    };
  }

  /**
   * "Resolve manually": the rebase of MR `iid` in a persistent worktree on the host, one action at a time. A child
   * whose parent moved is restacked onto that parent (or the target once it merged); any other MR is rebased onto its
   * target branch to resolve its merge conflicts.
   * The push is the external write (audited, dry run respected); after it the MRs stacked on this one are restacked.
   */
  async manual(
    repoId: string,
    iid: number,
    action: ManualAction,
  ): Promise<RestackManualState & { restackedAbove?: RestackOutcome | null }> {
    const wsId = this.d.workspaces.forRepo(repoId);
    if (!wsId) {
      throw new ActionError(409, 'no_workspace', 'No Cockpit workspace has this repository.');
    }
    if (!this.d.host.wsRestackManual) {
      throw new ActionError(
        409,
        'host_outdated',
        'The host agent is too old to restack: update it.',
      );
    }
    const branch = this.d.store.db
      .select({ b: mrs.sourceBranch })
      .from(mrs)
      .where(and(eq(mrs.repoId, repoId), eq(mrs.iid, iid)))
      .get()?.b;
    if (!branch) throw new ActionError(404, 'mr_not_found', 'This MR is not in the cache.');
    const ref = this.d.workspaces.ref(wsId);
    const call = (op: RestackManualOp) => this.d.host.wsRestackManual!(ref, op);

    if (action.action === 'start') {
      const link = this.childLink(repoId, iid);
      if (link) return call({ action: 'start', branch, onto: link.onto, oldBase: link.oldBase });
      // Not a restack: resolve the MR's conflicts with its target by rebasing it onto the target branch.
      const mr = this.d.store.db
        .select({ state: mrs.state, target: mrs.targetBranch })
        .from(mrs)
        .where(and(eq(mrs.repoId, repoId), eq(mrs.iid, iid)))
        .get();
      if (!mr || (mr.state !== 'opened' && mr.state !== 'locked')) {
        throw new ActionError(409, 'mr_not_open', 'This MR is not open.');
      }
      const self = repoStackMembers(this.d.store, repoId).find((m) => m.iid === iid);
      if (self?.parentIid != null) {
        // Rebasing onto the target would rewrite the parent's commits inside this branch and break the stack.
        throw new ActionError(
          409,
          'stacked',
          `This MR is stacked on !${self.parentIid}: resolve conflicts on the bottom MR of the stack first, then restack.`,
        );
      }
      return call({ action: 'start', branch, onto: mr.target });
    }
    if (action.action !== 'push') return call({ ...action, branch } as RestackManualOp);

    const out = await guardedWrite<RestackManualState>(
      { dryRun: this.d.dryRun, audit: this.d.audit, log: this.d.log },
      {
        actor: 'user',
        action: 'mr.restack.manual',
        targetType: 'mr',
        targetId: `${repoId}!${iid}`,
        confirmed: true,
        before: { branch },
        after: { push: true },
        afterResult: (r) => ({
          oldHead: r.tip,
          newHead: r.head,
          backupRef: `refs/cockpit/pre-restack/${branch}`,
        }),
        run: () => call({ action: 'push', branch }),
      },
    );
    if (out.dryRun) return call({ action: 'status', branch });
    this.mark(repoId, [iid], null);
    await this.d.resync(repoId, [iid]).catch(() => undefined);
    // The MRs stacked on this one now sit on its old head: move them too (their own conflicts show on them).
    let above: RestackOutcome | null = null;
    try {
      above = await this.restack(repoId, iid, 'manual');
    } catch (e) {
      this.d.log.warn({ repo: repoId, iid, err: (e as Error).message }, 'restack above failed');
    }
    return { ...out.result, restackedAbove: above };
  }

  /** The stored restack state of an MR. */
  stateOf(repoId: string, iid: number) {
    return getRestackState(repoId, iid);
  }
}
