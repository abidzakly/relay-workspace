import { commitTree, type SquashOptions, squashForMr, wsLog } from './branchOps';
import { rebaseOntoOrigin } from './rebaseOps';
import type {
  CockpitSession,
  DiffFile,
  FetchFailure,
  FlutterDevice,
  FolderPickResult,
  LocalBranchList,
  RunTargets,
} from '@relay/shared';
import { wsDeleteBranch } from './branchDelete';
import { pickFolderNative } from './folderPicker';
import { wsListBranches } from './branchList';
import { fetchOriginReport } from './fetchFailure';
import { ensureAgentRules } from './agentRules';
import {
  addWorktree,
  type ExistingBranch,
  checkoutBranch,
  cleanTree,
  integrityCheck,
  removeWorktree,
  startBranch,
} from './workflowOps';
import {
  tmpCleanupApply,
  tmpCleanupFacts,
  wsCleanupApply,
  wsCleanupFacts,
  type WsCleanupItem,
} from './wsCleanup';
import { latestWebShot } from './webTestBrowser';
import {
  chooseRunFlavor,
  flutterDevices,
  launchEmulator,
  readRunTargets,
  SessionManager,
  type SessionEvent,
} from './sessions';
import { SessionStore } from './sessionStore';
import {
  chooseWebScript,
  freePort,
  needsInstall,
  projectKind,
  readWebTargets,
  webRunSteps,
} from './webRun';
import type { Logger } from '../../util/logger';
import { hostAgentModels, type HostAgentModels } from './agentAccount';
import { hostAgentUsage } from './agentUsage';
import type { HostAgentUsage } from '@relay/shared';
import { claudeAvailability, runClaudeCli } from './claudeCli';
import { cursorAvailability, runCursorCli } from './cursorCli';
import { antigravityAvailability, runAntigravityCli } from './antigravityCli';
import { codexAvailability, runCodexCli } from './codexCli';
import {
  hermesAddKey,
  hermesAvailability,
  hermesCancelLogin,
  hermesKeyProviders,
  hermesLoginState,
  hermesLogout,
  hermesStartLogin,
  runHermesCli,
} from './hermesCli';
import {
  CockpitHostError,
  type AiRunRequest,
  type CockpitHost,
  type CockpitHostHealth,
  type SessionStartOpts,
  type WsRef,
  type WsValidation,
  type HermesOp,
} from './host';
import {
  checkpoint,
  guardWorkspace,
  parseWorkspaceRoots,
  readWsFile,
  saveAttachment,
  writeWsFile,
  wsDiff,
  wsIdentity,
  wsStatus,
  wsTree,
  type DiffMode,
  type WsStatus,
} from './workspaceFs';

export interface LocalCockpitHostOptions {
  log: Logger;
  /** Allowed workspace roots; default from `HOST_AGENT_WORKSPACE_ROOTS` (or `~/Work`). */
  workspaceRoots?: readonly string[];
  /** Where agent sessions are kept until ended (`<DATA_DIR>/cockpit-sessions`). Unset = memory only. */
  sessionsDir?: string;
}

/** Runs everything on this machine. Also the engine behind the host agent's `/v1/cockpit/*` routes. */
export class LocalCockpitHost implements CockpitHost {
  readonly roots: readonly string[];
  private mgr: SessionManager | null = null;
  private readonly store: SessionStore | null;

  constructor(protected readonly o: LocalCockpitHostOptions) {
    this.roots = o.workspaceRoots ?? parseWorkspaceRoots(process.env.HOST_AGENT_WORKSPACE_ROOTS);
    this.store = o.sessionsDir ? new SessionStore(o.sessionsDir, o.log) : null;
  }

  /** Created on first use: node-pty loads only when a session is wanted. */
  private get manager(): SessionManager {
    this.mgr ??= new SessionManager(this.o.log, Date.now, undefined, this.store);
    return this.mgr;
  }

  health(refresh = false): Promise<CockpitHostHealth> {
    return Promise.resolve({
      claude: claudeAvailability(refresh),
      cursor: cursorAvailability(refresh),
      antigravity: antigravityAvailability(refresh),
      codex: codexAvailability(refresh),
      hermes: hermesAvailability(refresh),
    });
  }

  ai(req: AiRunRequest): Promise<{ text: string }> {
    switch (req.engine) {
      case 'cursor':
        return runCursorCli(req);
      case 'antigravity':
        return runAntigravityCli(req);
      case 'codex':
        return runCodexCli(req);
      case 'hermes':
        return runHermesCli(req);
      default:
        return runClaudeCli(req);
    }
  }

  hermes(o: HermesOp): Promise<unknown> {
    switch (o.op) {
      case 'keyProviders':
        return Promise.resolve(hermesKeyProviders());
      case 'addKey':
        hermesAddKey(o.provider, o.key);
        return Promise.resolve({ ok: true });
      case 'logout':
        hermesLogout(o.provider);
        return Promise.resolve({ ok: true });
      case 'startLogin':
        return Promise.resolve(hermesStartLogin(o.provider));
      case 'loginState':
        return Promise.resolve(hermesLoginState(o.id));
      case 'cancelLogin':
        hermesCancelLogin(o.id);
        return Promise.resolve({ ok: true });
    }
  }

  agentModels(refresh = false): Promise<HostAgentModels> {
    return hostAgentModels(refresh);
  }

  agentUsage(refresh = false): Promise<HostAgentUsage> {
    return hostAgentUsage(refresh);
  }

  protected cwd(ref: WsRef): Promise<string> {
    return guardWorkspace(ref.path, this.roots);
  }

  /** The folder dialog, then the same checks as adding the workspace (inside the roots, the repository root). */
  async pickFolder(): Promise<FolderPickResult> {
    const r = await pickFolderNative(this.roots[0]);
    if (r.status !== 'picked') return r;
    const v = await this.wsValidate({ path: r.path, wsId: 'pick' });
    return { status: 'picked', path: v.realPath, branch: v.branch, origin: v.origin };
  }

  async wsValidate(ref: WsRef): Promise<WsValidation> {
    const real = await this.cwd(ref);
    const id = await wsIdentity(real);
    if (id.top !== real) {
      throw new CockpitHostError(
        'ws_not_repo_root',
        `Pick the repository root (${id.top}), not a sub-directory.`,
        422,
      );
    }
    return { realPath: real, branch: id.branch, origin: id.origin };
  }

  async wsEnsureAgentRules(ref: WsRef): Promise<void> {
    await ensureAgentRules(await this.cwd(ref));
  }

  async wsStatus(ref: WsRef): Promise<WsStatus> {
    return wsStatus(await this.cwd(ref));
  }

  async wsListBranches(ref: WsRef): Promise<LocalBranchList> {
    return wsListBranches(await this.cwd(ref));
  }

  async wsDeleteBranch(ref: WsRef, branch: string, force: boolean): Promise<{ sha: string }> {
    return wsDeleteBranch(await this.cwd(ref), branch, force);
  }

  async wsFetch(ref: WsRef): Promise<FetchFailure | null> {
    return fetchOriginReport(await this.cwd(ref));
  }

  async wsDiff(
    ref: WsRef,
    mode: DiffMode,
    base?: string,
  ): Promise<{ files: DiffFile[]; label: string }> {
    return wsDiff(await this.cwd(ref), ref.wsId, mode, base);
  }

  async wsTree(ref: WsRef): Promise<{ paths: string[]; truncated: boolean }> {
    return wsTree(await this.cwd(ref));
  }

  async wsReadFile(ref: WsRef, rel: string) {
    return readWsFile(await this.cwd(ref), rel);
  }

  async wsWriteFile(ref: WsRef, rel: string, content: string, expectedHash: string | null) {
    return writeWsFile(await this.cwd(ref), rel, content, expectedHash);
  }

  async wsCheckpoint(ref: WsRef): Promise<{ n: number }> {
    return { n: await checkpoint(await this.cwd(ref), ref.wsId) };
  }

  async sessionStart(ref: WsRef, opts: SessionStartOpts): Promise<CockpitSession> {
    const cwd = await this.cwd(ref);
    // Covers workspaces registered earlier and rule files deleted since; a failure must not block the session.
    await ensureAgentRules(cwd).catch((e: unknown) =>
      this.o.log.warn({ wsId: ref.wsId, err: (e as Error).message }, 'agent rules not written'),
    );
    const flutter =
      opts.kind === 'flutter'
        ? {
            flavor: chooseRunFlavor(await readRunTargets(cwd), opts.flavor),
            mode: opts.mode ?? 'debug',
            ios: opts.ios ?? false,
          }
        : undefined;
    let web: { steps: ReturnType<typeof webRunSteps>; port: number; script: string } | undefined;
    if (opts.kind === 'web') {
      const targets = readWebTargets(cwd);
      if (!targets) {
        throw new CockpitHostError('not_web', 'No readable package.json in this workspace', 422);
      }
      const script = chooseWebScript(targets, opts.script);
      web = {
        steps: webRunSteps(targets.pm, script, needsInstall(cwd, targets.pm)),
        port: await freePort(),
        script,
      };
    }
    return this.manager.start({
      cwd,
      wsId: ref.wsId,
      kind: opts.kind,
      deviceId: opts.deviceId,
      cols: opts.cols,
      rows: opts.rows,
      testRun: opts.testRun,
      figma: opts.figma,
      claudeBackend: opts.claudeBackend,
      flutter,
      web,
      model: opts.model,
      execModel: opts.execModel,
      execEffort: opts.execEffort,
      execSwitch: opts.execSwitch,
      planPermissions: opts.planPermissions,
      title: opts.title,
      cardId: opts.cardId,
    });
  }

  sessions(): Promise<CockpitSession[]> {
    // Kept sessions from before a restart are listed without waiting for a new one.
    const mgr = this.mgr ?? (this.store?.hasAny() ? this.manager : null);
    return Promise.resolve(mgr ? mgr.list() : []);
  }

  sessionInput(id: string, data: string): Promise<void> {
    this.manager.input(id, data);
    return Promise.resolve();
  }

  sessionResize(id: string, cols: number, rows: number): Promise<void> {
    this.manager.resize(id, cols, rows);
    return Promise.resolve();
  }

  sessionKill(id: string): Promise<void> {
    this.manager.kill(id);
    return Promise.resolve();
  }

  sessionAttach(
    id: string,
    since: number,
    onEvent: (e: SessionEvent) => void,
    signal: AbortSignal,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      let detach: (() => void) | null = null;
      const done = () => {
        detach?.();
        resolve();
      };
      try {
        detach = this.manager.attach(id, since, (e) => {
          onEvent(e);
          if (e.t === 'exit') queueMicrotask(done);
        });
      } catch (e) {
        reject(e as Error);
        return;
      }
      if (signal.aborted) done();
      else signal.addEventListener('abort', done, { once: true });
    });
  }

  async flutterDevices(ref: WsRef): Promise<FlutterDevice[]> {
    return flutterDevices(await this.cwd(ref));
  }

  async flutterRunTargets(ref: WsRef): Promise<RunTargets> {
    const cwd = await this.cwd(ref);
    const kind = projectKind(cwd);
    const web = kind === 'web' ? readWebTargets(cwd) : null;
    return { ...(await readRunTargets(cwd)), kind, ...(web ? { web } : {}) };
  }

  async flutterLaunchEmulator(ref: WsRef, emulatorId: string): Promise<void> {
    launchEmulator(await this.cwd(ref), emulatorId);
  }

  async wsIntegrity(ref: WsRef) {
    return integrityCheck(await this.cwd(ref));
  }

  async wsLog(ref: WsRef, base: string) {
    return wsLog(await this.cwd(ref), base);
  }

  async wsSquashForMr(ref: WsRef, branch: string, base: string, opts?: SquashOptions) {
    return squashForMr(await this.cwd(ref), branch, base, opts);
  }

  async wsRebaseOnto(ref: WsRef, parent: string) {
    return rebaseOntoOrigin(await this.cwd(ref), parent);
  }

  async wsStartBranch(ref: WsRef, branch: string, base: string, existing?: ExistingBranch) {
    return startBranch(await this.cwd(ref), branch, base, existing);
  }

  async wsAddWorktree(ref: WsRef, branch: string, base: string, existing?: ExistingBranch) {
    const parent = await this.cwd(ref);
    const { path, replaced, reused } = await addWorktree(parent, branch, base, existing);
    try {
      // The worktree is a workspace of its own: the same root rule applies to it.
      return { path: await guardWorkspace(path, this.roots), replaced, reused };
    } catch (e) {
      await removeWorktree(parent, path).catch(() => undefined);
      throw e;
    }
  }

  async wsRemoveWorktree(ref: WsRef, path: string) {
    await removeWorktree(await this.cwd(ref), path);
  }

  async wsCleanTree(ref: WsRef, mode: 'stash' | 'discard') {
    return cleanTree(await this.cwd(ref), mode);
  }

  async wsCommit(ref: WsRef, opts: { message?: string | undefined; amend: boolean; base: string }) {
    return commitTree(await this.cwd(ref), opts);
  }

  async wsCheckoutBranch(ref: WsRef, branch: string) {
    return checkoutBranch(await this.cwd(ref), branch);
  }

  async wsSaveAttachment(ref: WsRef, group: string, name: string, dataBase64: string) {
    return { path: await saveAttachment(await this.cwd(ref), group, name, dataBase64) };
  }

  async wsCleanupFacts(ref: WsRef, base: string) {
    return wsCleanupFacts(await this.cwd(ref), base);
  }

  async wsCleanupApply(ref: WsRef, base: string, items: readonly WsCleanupItem[]) {
    return wsCleanupApply(await this.cwd(ref), base, items);
  }

  benchWebShot(runId: string, since: number): Promise<Buffer | null> {
    return latestWebShot(runId, since);
  }

  tmpCleanupFacts() {
    return tmpCleanupFacts();
  }

  tmpCleanupApply(names: readonly string[]) {
    return tmpCleanupApply(names);
  }

  /** Stops whatever the host owns (PTY sessions). */
  close(): void {
    this.mgr?.close();
  }
}
