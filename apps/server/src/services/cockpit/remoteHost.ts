import type {
  PickOp,
  PickOpResult,
  AccountOp,
  AgentReachInstallResult,
  AgentReachStatus,
  ChatFsOp,
  ChatStorageOp,
} from '@relay/shared';
import type { CommitResult, SquashOptions, SquashResult, WsCommit } from './branchOps';
import {
  AgentRefusedError,
  AgentUnreachableError,
  type HostAgentClient,
} from '../../hostAgent/client';
import type {
  CockpitSession,
  DiffFile,
  FetchFailure,
  FlutterDevice,
  FolderPickResult,
  LocalBranch,
  LocalDirListing,
  LocalBranchList,
  RunTargets,
} from '@relay/shared';
import { readNdjson } from '../../hostAgent/protocol';
import type { HostAgentModels } from './agentAccount';
import type {
  BranchFilesCheck,
  HostAgentUsage,
  SessionBranchCheck,
  SessionBranchRequest,
  WsRunResult,
} from '@relay/shared';
import type { RebaseResult } from './rebaseOps';
import type { RestackRequest, RestackResult } from './restackOps';
import type { RestackManualOp, RestackManualState } from './restackManualOps';
import type { SessionEvent } from './sessions';
import type { ExistingBranch, IntegrityStep } from './workflowOps';
import type {
  CleanupApplyResult,
  TmpCleanupFacts,
  WsCleanupFacts,
  WsCleanupItem,
} from './wsCleanup';
import {
  CockpitHostError,
  type AiRunRequest,
  type CheckoutBranchResult,
  type CockpitHost,
  type CockpitHostHealth,
  type SessionStartOpts,
  type WsRef,
  type WsValidation,
  type HermesOp,
  type SessionSwitchRequest,
  type SessionUpdate,
} from './host';
import type { DiffMode, WsStatus } from './workspaceFs';

/** Maps agent failures to `CockpitHostError` (the agent answers `{ error, code }` on refusals). */
/** A call an older host agent does not know (404): it needs an update. */
async function outdatedOn404<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof CockpitHostError && e.status === 404 && e.code !== 'session_not_found') {
      throw new CockpitHostError(
        'host_agent_outdated',
        'Update the host agent (restart `pnpm agent`) to edit messages in a chat.',
        501,
      );
    }
    throw e;
  }
}

export async function viaAgent<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof AgentUnreachableError)
      throw new CockpitHostError('agent_unreachable', e.message, 503);
    if (e instanceof AgentRefusedError) {
      let code = 'agent_refused';
      let message = e.message;
      let details: unknown;
      try {
        const b = JSON.parse(e.detail) as { code?: unknown; error?: unknown; details?: unknown };
        if (typeof b.code === 'string') code = b.code;
        if (typeof b.error === 'string') message = b.error;
        details = b.details;
      } catch {
        /* not JSON */
      }
      throw new CockpitHostError(code, message, e.status >= 500 ? 502 : e.status, details);
    }
    throw e;
  }
}

/** The dashboard in Docker: everything runs on the Mac through `pnpm agent`. */
export class RemoteCockpitHost implements CockpitHost {
  constructor(
    protected readonly agent: HostAgentClient,
    /** The `@` mention folders setting, as typed; sent along so the Mac expands `~` itself. */
    private readonly mentionRoots?: () => readonly string[] | undefined,
  ) {}

  /** `{ roots }` when the setting is set (an older agent ignores the field and keeps its workspace roots). */
  private rootsBody(roots?: readonly string[]): { roots?: readonly string[] } {
    const r = roots ?? this.mentionRoots?.();
    return r?.length ? { roots: r } : {};
  }

  health(refresh = false): Promise<CockpitHostHealth> {
    return viaAgent(() =>
      this.agent.json<CockpitHostHealth>(
        'GET',
        `/v1/cockpit/health${refresh ? '?refresh=1' : ''}`,
        undefined,
        20_000,
      ),
    );
  }

  ai(req: AiRunRequest): Promise<{ text: string }> {
    return viaAgent(() =>
      this.agent.json<{ text: string }>('POST', '/v1/cockpit/ai', req, req.timeoutMs + 10_000),
    );
  }

  hermes(o: HermesOp): Promise<unknown> {
    return viaAgent(() => this.agent.json<unknown>('POST', '/v1/cockpit/hermes', o, 60_000));
  }

  accounts(o: AccountOp): Promise<unknown> {
    return viaAgent(() => this.agent.json<unknown>('POST', '/v1/cockpit/accounts', o, 60_000));
  }

  agentModels(refresh = false): Promise<HostAgentModels> {
    return viaAgent(() =>
      this.agent.json<HostAgentModels>(
        'GET',
        `/v1/cockpit/agent-models${refresh ? '?refresh=1' : ''}`,
        undefined,
        60_000,
      ),
    );
  }

  agentUsage(refresh = false): Promise<HostAgentUsage> {
    return viaAgent(() =>
      this.agent.json<HostAgentUsage>(
        'GET',
        `/v1/cockpit/agent-usage${refresh ? '?refresh=1' : ''}`,
        undefined,
        30_000,
      ),
    );
  }

  private ws<T>(op: string, body: Record<string, unknown>, timeoutMs = 90_000): Promise<T> {
    return viaAgent(() => this.agent.json<T>('POST', `/v1/cockpit/ws/${op}`, body, timeoutMs));
  }

  /** The dialog opens on the Mac and waits for a person, so allow minutes, not seconds. */
  async pickFolder(): Promise<FolderPickResult> {
    try {
      return await viaAgent(() =>
        this.agent.json<FolderPickResult>('POST', '/v1/cockpit/pick-folder', {}, 6 * 60_000),
      );
    } catch (e) {
      // An agent from before the folder dialog.
      if (e instanceof CockpitHostError && e.status === 404) {
        return { status: 'unsupported', reason: 'Update the host agent to choose a folder.' };
      }
      throw e;
    }
  }

  async fsList(dir: string, roots?: readonly string[]): Promise<LocalDirListing> {
    try {
      return await viaAgent(() =>
        this.agent.json<LocalDirListing>(
          'POST',
          '/v1/cockpit/fs/list',
          { dir, ...this.rootsBody(roots) },
          15_000,
        ),
      );
    } catch (e) {
      // An agent from before `@` mentions.
      if (e instanceof CockpitHostError && e.status === 404 && e.code !== 'file_not_found') {
        return { status: 'unsupported', reason: 'Update the host agent to mention local files.' };
      }
      throw e;
    }
  }

  fsReadText(
    path: string,
    roots?: readonly string[],
  ): Promise<{ path: string; content: string; truncated: boolean }> {
    return viaAgent(() =>
      this.agent.json<{ path: string; content: string; truncated: boolean }>(
        'POST',
        '/v1/cockpit/fs/read',
        { path, ...this.rootsBody(roots) },
        15_000,
      ),
    );
  }

  wsValidate(ref: WsRef): Promise<WsValidation> {
    return this.ws('validate', { ref });
  }
  async wsEnsureAgentRules(ref: WsRef): Promise<void> {
    await this.ws('agent-rules', { ref });
  }
  wsStatus(ref: WsRef): Promise<WsStatus> {
    return this.ws('status', { ref });
  }
  async wsRun(ref: WsRef, command: string): Promise<WsRunResult> {
    try {
      return await this.ws<WsRunResult>('run', { ref, command }, 6 * 60_000);
    } catch (e) {
      // An agent from before the run bar.
      if (e instanceof CockpitHostError && e.status === 404) {
        throw new CockpitHostError(
          'host_agent_outdated',
          'Update the host agent to run commands from Cockpit.',
          501,
        );
      }
      throw e;
    }
  }
  async wsListBranches(ref: WsRef): Promise<LocalBranchList> {
    const r = await this.ws<LocalBranchList | LocalBranch[]>('list-branches', { ref });
    // An agent from before "mine" answers the bare list.
    return Array.isArray(r) ? { branches: r, me: null } : r;
  }
  wsDeleteBranch(ref: WsRef, branch: string, force: boolean): Promise<{ sha: string }> {
    return this.ws('delete-branch', { ref, branch, force });
  }
  async wsFetch(ref: WsRef): Promise<FetchFailure | null> {
    const r = await this.ws<{ fetchFailed: FetchFailure | null }>('fetch', { ref }, 60_000);
    return r.fetchFailed;
  }
  wsDiff(ref: WsRef, mode: DiffMode, base?: string): Promise<{ files: DiffFile[]; label: string }> {
    return this.ws('diff', { ref, mode, ...(base ? { base } : {}) });
  }
  wsTree(ref: WsRef): Promise<{ paths: string[]; truncated: boolean }> {
    return this.ws('tree', { ref });
  }
  wsReadFile(ref: WsRef, rel: string): Promise<{ content: string; hash: string; size: number }> {
    return this.ws('read', { ref, rel });
  }
  wsWriteFile(
    ref: WsRef,
    rel: string,
    content: string,
    expectedHash: string | null,
  ): Promise<{ hash: string }> {
    return this.ws('write', { ref, rel, content, expectedHash });
  }
  wsCheckpoint(ref: WsRef): Promise<{ n: number; head?: string | null }> {
    return this.ws('checkpoint', { ref });
  }

  private s<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    timeoutMs = 20_000,
  ): Promise<T> {
    return viaAgent(() =>
      this.agent.json<T>(method, `/v1/cockpit/sessions${path}`, body, timeoutMs),
    );
  }

  sessionStart(ref: WsRef, opts: SessionStartOpts): Promise<CockpitSession> {
    return this.s('POST', '', { ref, ...opts });
  }
  sessions(): Promise<CockpitSession[]> {
    return this.s('GET', '');
  }
  async sessionInput(id: string, data: string): Promise<void> {
    await this.s('POST', `/${id}/input`, { data });
  }
  async sessionResize(id: string, cols: number, rows: number): Promise<void> {
    await this.s('POST', `/${id}/resize`, { cols, rows });
  }
  async sessionKill(id: string): Promise<void> {
    await this.s('POST', `/${id}/kill`, {});
  }
  async sessionPause(id: string): Promise<void> {
    await this.s('POST', `/${id}/pause`, {});
  }
  sessionUpdate(id: string, patch: SessionUpdate): Promise<CockpitSession> {
    return this.s('POST', `/${id}/update`, patch);
  }
  async sessionSetFigmaWrite(id: string, write: boolean): Promise<CockpitSession> {
    try {
      return await this.s<CockpitSession>('POST', `/${id}/figma-write`, { write });
    } catch (e) {
      // An agent from before Figma edits could be turned on in a running chat.
      if (e instanceof CockpitHostError && e.status === 404) {
        throw new CockpitHostError(
          'host_agent_outdated',
          'Update the host agent (restart `pnpm agent`) to change Figma edits in a running chat.',
          501,
        );
      }
      throw e;
    }
  }
  agentReachStatus(refresh = false): Promise<AgentReachStatus> {
    return viaAgent(() =>
      this.agent.json<AgentReachStatus>(
        'GET',
        `/v1/cockpit/agent-reach${refresh ? '?refresh=1' : ''}`,
        undefined,
        30_000,
      ),
    );
  }
  /** An install downloads and builds tools: allow minutes. */
  agentReachInstall(): Promise<AgentReachInstallResult> {
    return viaAgent(() =>
      this.agent.json<AgentReachInstallResult>(
        'POST',
        '/v1/cockpit/agent-reach/install',
        {},
        11 * 60_000,
      ),
    );
  }
  /** Slim rewrites a transcript of tens of MB; a delete or the leftover scan walks the CLI folders. */
  chatStorage(op: ChatStorageOp): Promise<unknown> {
    return viaAgent(() =>
      this.agent.json<unknown>('POST', '/v1/cockpit/chat-storage', op, 3 * 60_000),
    );
  }
  /** The folder dialog waits for a person: minutes, like `pickFolder`. */
  chatFs(op: ChatFsOp): Promise<unknown> {
    return viaAgent(() =>
      this.agent.json<unknown>(
        'POST',
        '/v1/cockpit/chat-fs',
        op,
        op.op === 'pick' ? 6 * 60_000 : 60_000,
      ),
    );
  }
  sessionSwitch(id: string, req: SessionSwitchRequest): Promise<CockpitSession> {
    return this.s('POST', `/${id}/switch`, req, 60_000);
  }
  async sessionBranch(id: string, req: SessionBranchRequest): Promise<CockpitSession> {
    return outdatedOn404(() => this.s<CockpitSession>('POST', `/${id}/branch`, req, 120_000));
  }
  async sessionBranchCheck(id: string, req: SessionBranchCheck): Promise<BranchFilesCheck> {
    return outdatedOn404(() =>
      this.s<BranchFilesCheck>('POST', `/${id}/branch-check`, req, 60_000),
    );
  }
  async sessionAttach(
    id: string,
    since: number,
    onEvent: (e: SessionEvent) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const body = await viaAgent(() =>
      this.agent.stream(`/v1/cockpit/sessions/${id}/attach?since=${since}`, signal),
    );
    try {
      for await (const e of readNdjson<SessionEvent | { t: 'hb' }>(body)) {
        if (e.t === 'hb') continue;
        onEvent(e);
        if (e.t === 'exit') return;
      }
    } catch (e) {
      if (!signal.aborted) throw e;
    }
  }
  flutterDevices(ref: WsRef): Promise<FlutterDevice[]> {
    return this.ws('devices', { ref }, 120_000);
  }
  flutterRunTargets(ref: WsRef): Promise<RunTargets> {
    return this.ws('run-targets', { ref });
  }
  async flutterLaunchEmulator(ref: WsRef, emulatorId: string): Promise<void> {
    await this.ws('launch-emulator', { ref, emulatorId });
  }
  wsIntegrity(ref: WsRef): Promise<{ ok: boolean; steps: IntegrityStep[] }> {
    return this.ws('integrity', { ref }, 11 * 60_000);
  }
  wsLog(ref: WsRef, base: string): Promise<WsCommit[]> {
    return this.ws('log', { ref, base });
  }
  wsSquashForMr(
    ref: WsRef,
    branch: string,
    base: string,
    opts?: SquashOptions,
  ): Promise<SquashResult> {
    // An older host agent drops `restack` and refuses with `has_children` again: nothing is rewritten.
    return this.ws(
      'squash-for-mr',
      { ref, branch, base, ...(opts?.restack ? { restack: true } : {}) },
      3 * 60_000,
    );
  }
  wsPick(ref: WsRef, op: PickOp): Promise<PickOpResult> {
    return this.ws('pick', { ref, op }, 4 * 60_000);
  }
  wsRebaseOnto(ref: WsRef, parent: string): Promise<RebaseResult> {
    return this.ws('rebase-onto', { ref, parent }, 3 * 60_000);
  }
  wsRestackChildren(ref: WsRef, req: RestackRequest): Promise<RestackResult> {
    // An older host agent answers 404 `not_found`: the caller keeps the "restack needed" badge.
    // Each child also runs `flutter pub get` and `dart analyze` (twice when it finds errors).
    return this.ws('restack-children', { ref, req }, 30 * 60_000);
  }
  wsRestackManual(ref: WsRef, op: RestackManualOp): Promise<RestackManualState> {
    // `check` and `push` run `flutter pub get` and `dart analyze`.
    const slow = op.action === 'check' || op.action === 'commitFix' || op.action === 'push';
    return this.ws('restack-manual', { ref, op }, (slow ? 15 : 4) * 60_000);
  }
  wsStartBranch(
    ref: WsRef,
    branch: string,
    base: string,
    existing?: ExistingBranch,
  ): Promise<{ branch: string; base: string; replaced: boolean; reused?: boolean }> {
    // `replace` too: a host agent older than `existing` still understands that one.
    return this.ws('start-branch', {
      ref,
      branch,
      base,
      existing,
      replace: existing === 'replace',
    });
  }

  wsAddWorktree(
    ref: WsRef,
    branch: string,
    base: string,
    existing?: ExistingBranch,
  ): Promise<{ path: string; replaced?: boolean; reused?: boolean }> {
    return this.ws('add-worktree', { ref, branch, base, existing }, 3 * 60_000);
  }

  async wsRemoveWorktree(ref: WsRef, path: string): Promise<void> {
    await this.ws('remove-worktree', { ref, path });
  }

  wsCleanTree(
    ref: WsRef,
    mode: 'stash' | 'discard',
  ): Promise<{ mode: 'stash' | 'discard'; stash: string | null }> {
    return this.ws('clean-tree', { ref, clean: mode });
  }

  wsCommit(
    ref: WsRef,
    opts: { message?: string | undefined; amend: boolean; base: string },
  ): Promise<CommitResult> {
    return this.ws('commit', { ref, ...opts });
  }

  wsCheckoutBranch(ref: WsRef, branch: string): Promise<CheckoutBranchResult> {
    return this.ws('checkout-branch', { ref, branch });
  }

  wsSaveAttachment(
    ref: WsRef,
    group: string,
    name: string,
    dataBase64: string,
  ): Promise<{ path: string }> {
    return this.ws('save-attachment', { ref, group, name, dataBase64 });
  }
  wsReadAttachment(ref: WsRef, path: string): Promise<{ dataBase64: string; mime: string }> {
    return this.ws('read-attachment', { ref, path });
  }
  wsCleanupFacts(ref: WsRef, base: string): Promise<WsCleanupFacts> {
    return this.ws('cleanup-facts', { ref, base });
  }
  wsCleanupApply(
    ref: WsRef,
    base: string,
    items: readonly WsCleanupItem[],
  ): Promise<CleanupApplyResult> {
    // A prune fetches and may run `git gc`.
    return this.ws('cleanup-apply', { ref, base, items }, 7 * 60_000);
  }
  async benchWebShot(runId: string, since: number): Promise<Buffer | null> {
    const r = await viaAgent(() =>
      this.agent.json<{ png: string | null }>(
        'POST',
        '/v1/cockpit/bench-web-shot',
        { runId, since },
        30_000,
      ),
    );
    return r.png ? Buffer.from(r.png, 'base64') : null;
  }
  tmpCleanupFacts(): Promise<TmpCleanupFacts> {
    return viaAgent(() =>
      this.agent.json<TmpCleanupFacts>('POST', '/v1/cockpit/tmp-cleanup/facts', {}, 60_000),
    );
  }
  tmpCleanupApply(names: readonly string[]): Promise<CleanupApplyResult> {
    return viaAgent(() =>
      this.agent.json<CleanupApplyResult>(
        'POST',
        '/v1/cockpit/tmp-cleanup/apply',
        { names },
        60_000,
      ),
    );
  }
}
