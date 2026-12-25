import { dirname } from 'node:path';
import {
  isAgentKind,
  isConversationKind,
  type AccountOp,
  type ChatFsOp,
  type ChatStorageOp,
  type ChatMeta,
  type PickOp,
} from '@relay/shared';
import { agentReachInstall, agentReachStatus } from './agentReach';
import {
  ensureChatDir,
  parseChatRoots,
  pickChatFolder,
  readChatAttachment,
  saveChatAttachment,
} from './chatFs';
import { commitTree, type SquashOptions, squashForMr, wsLog } from './branchOps';
import { runPickOp } from './pickOps';
import { wsRun } from './runOps';
import { rebaseOntoOrigin } from './rebaseOps';
import { restackChildren, type RestackRequest } from './restackOps';
import { runRestackManualOp, type RestackManualOp } from './restackManualOps';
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
import { ChatStorageHost } from './chatStorage/chatStorageHost';
import {
  chooseRunFlavor,
  flutterDevices,
  launchEmulator,
  readRunTargets,
  SessionManager,
  type SessionEvent,
} from './sessions';
import { SessionStore } from './sessionStore';
import { headOf } from './turnSnapshots';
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
import { accountEnv, withEnv } from './accountHome';
import { AccountOps } from './accountOps';
import type {
  BranchFilesCheck,
  HostAgentUsage,
  LocalDirListing,
  SessionBranchCheck,
  SessionBranchRequest,
} from '@relay/shared';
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
  type SessionSwitchRequest,
  type SessionUpdate,
  type WsRef,
  type WsValidation,
  type HermesOp,
} from './host';
import {
  checkpoint,
  guardWorkspace,
  parseWorkspaceRoots,
  readWsFile,
  readWsAttachment,
  saveAttachment,
  writeWsFile,
  wsDiff,
  wsIdentity,
  wsStatus,
  wsTree,
  type DiffMode,
  type WsStatus,
} from './workspaceFs';
import { listLocalDir, readLocalText } from './localFiles';
import { parseMentionRoots } from './mentionRoots';

export interface LocalCockpitHostOptions {
  log: Logger;
  /** Allowed workspace roots; default from `HOST_AGENT_WORKSPACE_ROOTS` (or `~/Work`). */
  workspaceRoots?: readonly string[];
  /** Where agent sessions are kept until ended (`<DATA_DIR>/cockpit-sessions`). Unset = memory only. */
  sessionsDir?: string;
  /** The `@` mention folders setting, as typed; undefined = the workspace roots. */
  mentionRoots?: () => readonly string[] | undefined;
  /** Where chats may run; default from `HOST_AGENT_CHAT_ROOTS` (or the home folder). */
  chatRoots?: readonly string[];
}

/** Runs everything on this machine. Also the engine behind the host agent's `/v1/cockpit/*` routes. */
export class LocalCockpitHost implements CockpitHost {
  readonly roots: readonly string[];
  readonly chatRoots: readonly string[];
  private mgr: SessionManager | null = null;
  private readonly store: SessionStore | null;

  constructor(protected readonly o: LocalCockpitHostOptions) {
    this.roots = o.workspaceRoots ?? parseWorkspaceRoots(process.env.HOST_AGENT_WORKSPACE_ROOTS);
    this.chatRoots = o.chatRoots ?? parseChatRoots(process.env.HOST_AGENT_CHAT_ROOTS);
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
    const kind = req.engine ?? 'claude';
    if (req.account && isAgentKind(kind)) {
      const env = accountEnv(kind, req.account);
      return withEnv(env, () => this.runAi(req));
    }
    return this.runAi(req);
  }

  private accountOps: AccountOps | null = null;

  accounts(op: AccountOp): Promise<unknown> {
    this.accountOps ??= new AccountOps(this.o.log);
    return this.accountOps.run(op);
  }

  private runAi(req: AiRunRequest): Promise<{ text: string }> {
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

  async wsRun(ref: WsRef, command: string) {
    return wsRun(await this.cwd(ref), command);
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

  fsList(dir: string, roots?: readonly string[]): Promise<LocalDirListing> {
    return listLocalDir(dir, this.mentionRootsFor(roots));
  }

  fsReadText(path: string, roots?: readonly string[]) {
    return readLocalText(path, this.mentionRootsFor(roots));
  }

  /** Mention folders: the ones passed (host agent), else the setting, else the workspace roots. */
  private mentionRootsFor(roots?: readonly string[]): readonly string[] {
    const typed = roots ?? this.o.mentionRoots?.();
    const parsed = typed ? parseMentionRoots(typed) : [];
    return parsed.length ? parsed : this.roots;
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

  async wsCheckpoint(ref: WsRef): Promise<{ n: number; head?: string | null }> {
    const cwd = await this.cwd(ref);
    return { n: await checkpoint(cwd, ref.wsId), head: await headOf(cwd).catch(() => null) };
  }

  /** Chat folders: inside the chat roots, never a credentials folder or Relay's own data. */
  private get chatFsOptions() {
    return {
      roots: this.chatRoots,
      denied: this.o.sessionsDir ? [dirname(this.o.sessionsDir)] : [],
    };
  }

  agentReachStatus(refresh = false) {
    return agentReachStatus(refresh);
  }

  agentReachInstall() {
    return agentReachInstall();
  }

  private chatStore: ChatStorageHost | null = null;

  /** Chat storage needs the kept sessions (`sessionsDir`); a host without one keeps no chats to measure. */
  chatStorage(op: ChatStorageOp): Promise<unknown> {
    const dir = this.o.sessionsDir;
    if (!dir) throw new CockpitHostError('not_available', 'Chats are not kept on disk here.', 501);
    this.chatStore ??= new ChatStorageHost({
      sessionsDir: dir,
      subjects: () => this.manager.kept(),
      kill: (id) => this.manager.kill(id),
    });
    return this.chatStore.run(op);
  }

  async chatFs(op: ChatFsOp): Promise<unknown> {
    switch (op.op) {
      case 'roots':
        return { roots: [...this.chatRoots] };
      case 'pick':
        return pickChatFolder(op.start, this.chatFsOptions);
      case 'ensure':
        return { path: await ensureChatDir(op.path, op.create, this.chatFsOptions) };
      case 'attach':
        if (!(await this.sessions()).some((s) => s.id === op.sessionId && s.chat)) {
          throw new CockpitHostError('session_not_found', 'Unknown chat.', 404);
        }
        return {
          path: await saveChatAttachment(
            this.o.sessionsDir,
            op.sessionId,
            op.group,
            op.name,
            op.dataBase64,
          ),
        };
      case 'read':
        return readChatAttachment(this.o.sessionsDir, op.sessionId, op.path);
    }
  }

  /** A chat: an agent in any allowed folder, without the workspace's rules file or git steps. */
  private async chatStart(ref: WsRef, opts: SessionStartOpts, chat: Omit<ChatMeta, 'dir'>) {
    if (!isConversationKind(opts.kind) || opts.testRun) {
      throw new CockpitHostError('validation', 'A chat runs an agent.', 422);
    }
    const cwd = await ensureChatDir(ref.path, false, this.chatFsOptions);
    return this.manager.start({
      cwd,
      wsId: ref.wsId,
      kind: opts.kind,
      cols: opts.cols,
      rows: opts.rows,
      figma: opts.figma,
      meetings: opts.meetings,
      notion: opts.notion,
      bench: opts.bench,
      notionEnv: opts.notionEnv,
      claudeBackend: opts.claudeBackend,
      model: opts.model,
      execModel: opts.execModel,
      execEffort: opts.execEffort,
      execSwitch: opts.execSwitch,
      planPermissions: opts.planPermissions,
      title: opts.title,
      accounts: opts.accounts,
      chat: { ...chat, dir: cwd },
    });
  }

  async sessionStart(ref: WsRef, opts: SessionStartOpts): Promise<CockpitSession> {
    if (opts.chat) return this.chatStart(ref, opts, opts.chat);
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
      meetings: opts.meetings,
      notion: opts.notion,
      bench: opts.bench,
      notionEnv: opts.notionEnv,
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
      accounts: opts.accounts,
    });
  }

  sessionSwitch(id: string, req: SessionSwitchRequest): Promise<CockpitSession> {
    return Promise.resolve(this.manager.switchAgent(id, req));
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

  sessionPause(id: string): Promise<void> {
    this.manager.pause(id);
    return Promise.resolve();
  }

  sessionUpdate(id: string, patch: SessionUpdate): Promise<CockpitSession> {
    return Promise.resolve(this.manager.update(id, patch));
  }

  sessionSetFigmaWrite(id: string, write: boolean): Promise<CockpitSession> {
    return Promise.resolve(this.manager.setFigmaWrite(id, write));
  }

  sessionBranch(id: string, req: SessionBranchRequest): Promise<CockpitSession> {
    return this.manager.branch(id, req);
  }

  sessionBranchCheck(id: string, req: SessionBranchCheck): Promise<BranchFilesCheck> {
    return this.manager.branchCheck(id, req);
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

  async wsPick(ref: WsRef, op: PickOp) {
    return runPickOp(await this.cwd(ref), op);
  }

  async wsRebaseOnto(ref: WsRef, parent: string) {
    return rebaseOntoOrigin(await this.cwd(ref), parent);
  }

  async wsRestackChildren(ref: WsRef, req: RestackRequest) {
    return restackChildren(await this.cwd(ref), req);
  }

  async wsRestackManual(ref: WsRef, op: RestackManualOp) {
    return runRestackManualOp(await this.cwd(ref), op);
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

  async wsReadAttachment(ref: WsRef, path: string) {
    return readWsAttachment(await this.cwd(ref), path);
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
