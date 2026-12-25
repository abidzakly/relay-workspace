import { BranchesService } from './services/branches/branchesService';
import { join, resolve } from 'node:path';
import { AuditWriter } from './audit/auditLog';
import { stackedChildrenOf } from './services/mrStack';
import { StackRestackService } from './services/stackRestack';
import { RelayBuildService } from './services/relayBuild/service';
import { GitlabService } from './services/gitlabService';
import { SecretBox } from './config/crypto';
import {
  findRepoRoot,
  loadEnv,
  parseBuildPassEnv,
  parseTlsHosts,
  parseTlsUsers,
  resolveDataDir,
} from './config/env';
import { ConfigStore } from './config/store';
import { openDatabase, runMigrations } from './db';
import { mrMentionsFor } from './services/cockpit/mrMentionNote';
import { ModeSuggestService } from './services/cockpit/modeSuggest';
import { KeyPointsService } from './services/cockpit/keyPoints';
import { SessionDigestService } from './services/cockpit/sessionDigest';
import { mrs } from './db/schema';
import { ReviewAssistService } from './services/review/reviewAssist';
import { ChatFileStore } from './services/chatFiles';
import { and, eq, inArray } from 'drizzle-orm';
import { buildDashboardApp } from './http/dashboardApp';
import { JARVIS_SESSION_STATE, VoiceStore } from './services/voice/voiceStore';
import { JarvisReports } from './services/voice/jarvisReports';
import { JarvisSession } from './services/voice/jarvisSession';
import { VoiceRemote } from './services/voice/remote';
import { AgentAccountService } from './services/ai/accounts/accountService';
import { claudeBackendProfile, readApiKeys } from './services/ai/apiKeys';
import { loadPresets } from './config/presets';
import { moveLegacyDirs } from './config/legacyDirs';
import { listenDashboard, listenWebhook } from './http/listen';
import { buildWebhookApp } from './http/webhookApp';
import { ReviewDeskService } from './services/reviewDesk';
import { CalendarService } from './services/calendar/calendarService';
import { OAuthHub, type OAuthClients } from './services/oauth/oauthHub';
import { syncGitlabSignIn } from './services/oauth/gitlabSignIn';
import { normalizeWebhook } from './services/webhookEvents';
import { BuildQueue } from './services/buildQueue';
import { CardActions } from './services/cardActions';
import { CloneManager } from './services/cloneManager';
import { SigningFiles } from './services/signingFiles';
import { DriveService } from './services/driveService';
import {
  HostAgentClient,
  RemoteGitExec,
  RemotePtyBackend,
  RemoteScriptEnvWriter,
  RemoteScriptsHost,
} from './hostAgent/client';
import { LocalScriptEnvWriter, ScriptConfigService } from './services/scriptConfig';
import { LocalScriptsHost } from './services/scriptsHost';
import { AiService } from './services/ai/aiService';
import { MrCreateService } from './services/mrCreate';
import { MrNextService } from './services/mrNext';
import { TestBenchService } from './services/testBench/testBench';
import { TestBenchFlow } from './services/testBench/flow';
import { AiRunService } from './services/testBench/aiRun';
import { DeviceBridge } from './services/device/deviceBridge';
import { LocalDeviceHost, RemoteDeviceHost } from './services/device/deviceHost';
import { McpFigmaBridge } from './services/figma/bridgeClient';
import { RemoteFigmaBridge } from './services/figma/remoteBridge';
import { FigmaService } from './services/figma/figmaService';
import { FigmaAgentTools } from './services/figma/agentTools';
import { MeetingsAgentTools } from './services/calendar/meetingsAgentTools';
import { MeetingInsights } from './services/calendar/meetingInsights';
import { buildMrInbox } from './services/mrInbox';
import { listCards } from './services/notionStore';
import { FigmaRefs } from './services/figma/figmaRefs';
import { SESSION_FIGMA_STATE, SessionFigmaLinks } from './services/cockpit/sessionFigma';
import { ReadyForMrService } from './services/readyForMr';
import { createCommitReader, createDiffReader } from './services/deck/diffSources';
import { ReviewDeckService } from './services/deck/reviewDeck';
import { LocalCockpitHost } from './services/cockpit/localHost';
import { savedMentionRoots } from './services/cockpit/mentionRoots';
import { FindingImageStore } from './services/testBench/findingImages';
import { RemoteCockpitHost } from './services/cockpit/remoteHost';
import { WorkspaceService } from './services/cockpit/workspaces';
import { CockpitSessionService } from './services/cockpit/sessionService';
import { MR_SESSION_LINKS_STATE, MrSessionLinks } from './services/cockpit/mrSessionLinks';
import { BENCH_SESSION_LINKS_STATE, SessionBenchLinks } from './services/cockpit/sessionBenchLinks';
import { BenchAgentTools } from './services/testBench/benchAgentTools';
import { ACTION_QUEUES_STATE, ActionQueues } from './services/cockpit/actionQueue';
import { SESSION_SPLITS_STATE, SessionSplits } from './services/cockpit/sessionSplits';
import { SPLIT_TITLES_STATE } from './services/cockpit/splitTitleMigration';
import { CHAT_HOME_STATE, ChatService } from './services/cockpit/chats';
import { ChatStorageService } from './services/cockpit/chatStorage/chatStorageService';
import { DEFAULT_CHAT_HOME, type NotionEnv } from '@relay/shared';
import { CleanupService } from './services/cleanup/cleanupService';
import { recordAttachments } from './services/cockpit/attachmentStore';
import { CardContentService } from './services/cockpit/cardContent';
import { CockpitWorkflowService } from './services/cockpit/workflow';
import { CardStartQueueService } from './services/cockpit/cardStartQueue';
import { SESSION_STACKS_STATE, SessionStacksService } from './services/cockpit/sessionStacks';
import { defaultClonesRoot, GitExec } from './services/gitExec';
import { BuildAiFixService, LateBuildAiFixer } from './services/buildAiFix';
import { GamificationService } from './services/gamificationService';
import { HttpClient } from './services/httpClient';
import { NtfyChannel, resolveNtfy } from './services/ntfyChannel';
import { KpiService } from './services/kpiService';
import { ReaderService } from './services/readerService';
import { NotionService } from './services/notionService';
import { NotionDocsService } from './services/notionDocs';
import { NotionAgentTools } from './services/notionAgentTools';
import { SESSION_NOTION_STATE, SessionNotionDocs } from './services/cockpit/sessionNotion';
import { resolveAuthModes } from './config/authModes';
import { NotificationCenter } from './services/notificationCenter';
import { TokenIdentity } from './services/tokenIdentity';
import { Notifier } from './services/notifier';
import { THREAD_CHAT_SWEEP_MS } from './services/cockpit/threadChatStore';
import { PushService, resolveVapid } from './services/pushService';
import { ReleaseEngine } from './services/releaseEngine';
import { createReleaseHooks } from './services/releasePipeline';
import { ShareService } from './services/share';
import { WebhookProcessor } from './services/webhookProcessor';
import { auditToBus } from './sync/auditEvents';
import { EventBus } from './sync/eventBus';
import { Poller } from './sync/poller';
import { SyncEngine } from './sync/syncEngine';
import { createLogger } from './util/logger';
import { expandHome } from './util/platform';

/**
 * Boots: DB + migrations -> config store (needs MASTER_KEY) -> private dashboard (127.0.0.1:3000)
 * and public webhook listener (:3001, POST /webhook/:repoId only).
 */
async function main(): Promise<void> {
  const env = loadEnv();
  const log = createLogger({
    level: env.LOG_LEVEL,
    pretty: env.NODE_ENV !== 'production' && process.stdout.isTTY,
  });
  moveLegacyDirs(log);

  let box: SecretBox;
  try {
    box = SecretBox.fromEnv(env.MASTER_KEY);
  } catch (e) {
    log.fatal(
      { reason: (e as Error).message },
      "invalid MASTER_KEY. Generate one: node -e \"console.log(require('crypto').randomBytes(32).toString('base64'))\" and put it in .env",
    );
    process.exit(1);
  }

  const dbFile = join(resolveDataDir(env), 'app.db');
  const app = openDatabase(dbFile);
  runMigrations(app);
  const presets = loadPresets(findRepoRoot(), log);
  const store = new ConfigStore(app, box, Date.now, presets.global);
  // One in-process bus: engine + webhooks + audit emit into it, `GET /api/events` (SSE) forwards it.
  const bus = new EventBus(log);
  const audit = new AuditWriter(app, auditToBus(bus));

  // One outbound client, one engine + poller.
  const http = new HttpClient({ log });
  // Which GitLab user each repo token posts as: those notes count as mine.
  const tokenIdentity = new TokenIdentity({ config: store, http, log });
  const engine = new SyncEngine({ config: store, store: app, http, log, bus });
  const poller = new Poller({ engine, log });
  // Notifications: Web Push (VAPID from .env) + optional ntfy fallback behind one channel interface.
  const ntfy = new NtfyChannel(resolveNtfy(env), http, log);
  const push = new PushService({
    store: app,
    log,
    vapid: resolveVapid(env),
    otherChannels: () => [{ name: ntfy.name, configured: ntfy.isConfigured() }],
  });
  // Jarvis's data (settings, notes, quiets): the Notifier hands Jarvis's background reports every notification.
  const voiceStore = new VoiceStore(resolveDataDir(env), store);
  const notifier = new Notifier({
    config: store,
    store: app,
    bus,
    channels: [push, ntfy],
    log,
    jarvis: new JarvisReports({ store: voiceStore, bus, log }),
  });
  notifier.watchHealth();
  // Webhook intake: dedupe + async cache updates + debounced engine.refreshNow.
  // "Ready for MR": pushes from the webhook, a branch poll as fallback.
  const ready = new ReadyForMrService({ config: store, store: app, http, log, notifier, bus });
  // Reviews (the reviewer's desk): webhook first, a light to-do poll only for projects no webhook reaches.
  const reviewDesk = new ReviewDeskService({ config: store, http, log, audit, bus, notifier });
  // "Connect" sign-ins (Google, GitLab, Notion): OAuth clients from .env, the user's tokens encrypted in settings.
  const oauthClients: OAuthClients = {};
  if (env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET)
    oauthClients.google = {
      clientId: env.GOOGLE_OAUTH_CLIENT_ID,
      clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET,
    };
  if (env.GITLAB_OAUTH_CLIENT_ID)
    oauthClients.gitlab = {
      clientId: env.GITLAB_OAUTH_CLIENT_ID,
      ...(env.GITLAB_OAUTH_CLIENT_SECRET ? { clientSecret: env.GITLAB_OAUTH_CLIENT_SECRET } : {}),
    };
  if (env.NOTION_OAUTH_CLIENT_ID && env.NOTION_OAUTH_CLIENT_SECRET)
    oauthClients.notion = {
      clientId: env.NOTION_OAUTH_CLIENT_ID,
      clientSecret: env.NOTION_OAUTH_CLIENT_SECRET,
    };
  let onOAuthChange: (p: string) => void = () => undefined;
  const oauth = new OAuthHub({
    config: store,
    http,
    log,
    clients: oauthClients,
    redirectBase: `http://127.0.0.1:${env.DASHBOARD_PORT}`,
    ...(env.NOTION_OAUTH_REDIRECT_URI
      ? { redirectOverride: { notion: env.NOTION_OAUTH_REDIRECT_URI } }
      : {}),
    onChange: (p) => onOAuthChange(p),
  });
  // A GitLab or Notion sign-in stands in for a token left empty (repo, Reviews, Notion settings).
  store.setTokenFallbacks({
    gitlab: () => oauth.currentToken('gitlab'),
    notion: () => oauth.currentToken('notion'),
  });
  // Google Calendar (read-only): meetings for the floating alert + a push when one starts.
  const calendar = new CalendarService({
    config: store,
    http,
    bus,
    notifier,
    log,
    redirectUri: `http://127.0.0.1:${env.DASHBOARD_PORT}/api/calendar/oauth/callback`,
    oauth,
    ...(env.MICROSOFT_OAUTH_CLIENT_ID
      ? {
          microsoft: {
            clientId: env.MICROSOFT_OAUTH_CLIENT_ID,
            ...(env.MICROSOFT_OAUTH_CLIENT_SECRET
              ? { clientSecret: env.MICROSOFT_OAUTH_CLIENT_SECRET }
              : {}),
            tenant: env.MICROSOFT_OAUTH_TENANT,
            redirectUri: `http://127.0.0.1:${env.DASHBOARD_PORT}/api/calendar/microsoft/callback`,
          },
        }
      : {}),
  });
  oauth.setGoogleAccountHandler((g) => calendar.accounts?.accept(g));
  // GitLab and Google: one way in at a time. A config with no mode yet starts in Connect (Advanced mode off).
  resolveAuthModes({ store, log });
  onOAuthChange = (p) => {
    if (p === 'google') void calendar.refresh();
    if (p !== 'gitlab') return;
    const c = oauth.connection('gitlab');
    syncGitlabSignIn(store, c);
  };
  const webhooks = new WebhookProcessor({
    config: store,
    store: app,
    engine,
    bus,
    log,
    notifier,
    onPush: (repoId, ev) => ready.onPush(repoId, ev),
    onEvent: (projectId, ev) => reviewDesk.onWebhook(projectId, ev),
  });
  const interrupted = webhooks.recoverInterrupted();
  if (interrupted > 0) log.warn({ interrupted }, 'webhook deliveries cut off by the last shutdown');
  // Release runs: a crash is recorded as failed, for the user to resume. Paused jobs simply stay paused.
  // One GitExec + CloneManager: its per-repo queue must see the release engine and the build queue alike.
  // In Docker, git/flutter/vu run on the Mac through the host agent; the clones are on the Mac's disk, mounted here.
  const agent = env.HOST_AGENT_URL
    ? new HostAgentClient({ url: env.HOST_AGENT_URL, token: env.HOST_AGENT_TOKEN ?? '', log })
    : null;
  const gitDeps = {
    log,
    clonesRoot: env.CLONES_DIR ? resolve(expandHome(env.CLONES_DIR)) : defaultClonesRoot(),
    auth: (repoId: string) => {
      const repo = store.getRepo(repoId);
      return repo ? { cloneUrl: repo.cloneUrl, token: repo.gitlab.token ?? null } : null;
    },
  };
  const git = agent ? new RemoteGitExec({ ...gitDeps, client: agent }) : new GitExec(gitDeps);
  if (agent)
    log.info(
      { url: agent.url, clonesRoot: gitDeps.clonesRoot },
      'git, flutter and vu run through the host agent',
    );
  const clones = new CloneManager(git);
  // Release scripts (tools/bin): settings from the dashboard, written where the scripts run.
  const scripts = new ScriptConfigService({
    config: store,
    log,
    bus,
    writer: agent ? new RemoteScriptEnvWriter(agent) : new LocalScriptEnvWriter(),
    host: agent ? new RemoteScriptsHost(agent) : new LocalScriptsHost(),
  });
  scripts.watch();
  void scripts.writeFile();
  const release = new ReleaseEngine({
    scripts,
    config: store,
    store: app,
    audit,
    http,
    log,
    bus,
    git,
    clones,
    ...(agent
      ? { ptyBackend: new RemotePtyBackend(agent, (id) => store.getRepo(id)?.cloneUrl ?? null) }
      : {}),
  });
  const cutOff = release.recoverInterrupted();
  if (cutOff > 0) log.warn({ cutOff }, 'release jobs cut off by the last shutdown');
  // Builds. "Fix with AI & retry" reaches the AI service once it exists (below).
  const buildAiFix = new LateBuildAiFixer();
  const builds = new BuildQueue({
    aiFix: buildAiFix,
    config: store,
    jobs: release.jobs,
    git,
    clones,
    log,
    bus,
    apksDir: join(resolveDataDir(env), 'apks'),
    timeoutMs: env.BUILD_TIMEOUT_MIN * 60 * 1000,
    // `loadEnv` has refused a list this would reject.
    passEnv: parseBuildPassEnv(env.BUILD_PASS_ENV) ?? [],
    notifier,
  });
  const buildsCutOff = builds.recoverInterrupted();
  if (buildsCutOff > 0) log.warn({ buildsCutOff }, 'build jobs cut off by the last shutdown');
  // Drive upload + Share to QA.
  const share = new ShareService({
    config: store,
    builds,
    jobs: release.jobs,
    drive: new DriveService({ config: store, google: oauth, baseDir: findRepoRoot(), log }),
    audit,
    store: app,
    notifier,
    bus,
    log,
  });
  // Card writes, shared by the routes and a release's NOTION step so both respect one write lock per card.
  const cardActions = new CardActions({
    config: store,
    audit,
    store: app,
    notion: NotionService.fromConfig(store, { http, store: app, log }),
    log,
    bus,
  });
  // A release's BUILD .. DONE. Nothing can run yet: no request is accepted before this line.
  release.useHooks(
    createReleaseHooks({
      config: store,
      jobs: release.jobs,
      builds,
      share,
      cards: cardActions,
      bus,
    }),
  );

  // KPI: scorecards, month-end freeze, SLA and research pushes.
  const kpi = new KpiService({
    config: store,
    store: app,
    audit,
    notifier,
    bus,
    syncStatus: () => poller.status(),
    log,
  });

  // XP, streaks and badges, reconciled from the cache after each sync.
  const gamification = new GamificationService({
    config: store,
    store: app,
    kpi,
    bus,
    syncStatus: () => poller.status(),
    log,
  });
  gamification.start();

  // Mobile Dev Cockpit: local host, or the Mac through the agent in Docker. AI = the user's chain (Settings > AI).
  const mentionRoots = () => savedMentionRoots((name) => store.getState(name));
  const cockpitHost = agent
    ? new RemoteCockpitHost(agent, mentionRoots)
    : new LocalCockpitHost({
        log,
        sessionsDir: join(resolveDataDir(env), 'cockpit-sessions'),
        mentionRoots,
      });
  // Several logins per agent; the baton moves to the next one when a plan limit is spent.
  const agentAccounts = new AgentAccountService({ store, host: () => cockpitHost, bus, log });
  agentAccounts.start();
  const ai = new AiService({
    store: app,
    log,
    host: cockpitHost,
    accounts: agentAccounts,
    apiKey: env.ANTHROPIC_API_KEY,
    models: () => store.getGlobalStored().aiModels,
    tiers: () => store.getGlobalStored().aiTiers,
    chain: () => store.getGlobalStored().aiChain,
    apiKeys: () => readApiKeys(store),
    providersConfig: () => store.getGlobalStored().aiProviders,
    prompts: () => store.getGlobalStored().aiPrompts,
    language: () => store.getGlobalStored().aiLanguage,
  });
  // Which agent CLIs run, read once now: the first new chat after a start does not wait for the probe.
  void ai.engines().catch(() => undefined);
  buildAiFix.bind(new BuildAiFixService(ai));

  const workspaces = new WorkspaceService({ store: app, config: store, host: cockpitHost, bus });
  let liveSessionIds: () => Promise<string[]> = () => Promise.resolve([]);
  // The session tokens survive a restart: a kept session resumes with the token it was started with.
  const secretGrants = (name: string) => ({
    load: () => store.getSecret(name),
    save: (json: string | null) => store.setSecret(name, json),
  });
  // In Docker the bridge runs on the Mac, inside `pnpm agent`; the dashboard asks the agent for it.
  const figmaBridge = agent
    ? new RemoteFigmaBridge(agent)
    : new McpFigmaBridge({ command: env.FIGMA_BRIDGE_CMD, log });
  // Each Claude session gets the bridge tools through a loopback proxy with its own token. In Docker the session
  // runs on the Mac, where the dashboard is published on loopback.
  const figmaTools = new FigmaAgentTools({
    bridge: figmaBridge,
    audit,
    relayUrl: `http://127.0.0.1:${env.DASHBOARD_PORT}`,
    liveSessions: () => liveSessionIds(),
    persist: secretGrants('cockpit.figmaGrants'),
  });
  // Brief before a meeting, follow-up after it, the morning look-ahead: from the MRs and cards Relay already caches.
  const meetingInsights = new MeetingInsights({
    calendar,
    config: store,
    ai,
    mrs: () =>
      buildMrInbox(
        app,
        store.listReposFull(),
        store.getGlobal(),
        { state: 'open' },
        Date.now(),
        store.myUsernames(),
      ).items,
    cards: () => listCards(app),
    notifier,
    bus,
    enabled: () => store.getGlobalStored().features.calendar,
    log,
  });
  // Find people, read the calendar, make links and schedule from a session, through the same kind of proxy.
  const meetingsTools = new MeetingsAgentTools({
    calendar,
    insights: meetingInsights,
    audit,
    relayUrl: `http://127.0.0.1:${env.DASHBOARD_PORT}`,
    enabled: () => store.getGlobalStored().features.calendar,
    liveSessions: () => liveSessionIds(),
    persist: secretGrants('cockpit.meetingsGrants'),
  });
  // Every Figma read goes through the bridge (no REST API, no saved snapshot).
  const figma = new FigmaService({
    bridge: figmaBridge,
    cacheDir: join(resolveDataDir(env), 'figma'),
  });
  // Notion docs handed to agents: read with the Settings connection; the agent only gets read-only tools through Relay.
  const notionDocs = new NotionDocsService({
    notion: NotionService.fromConfig(store, { http, store: app, log }),
    http,
  });
  const sessionNotion = new SessionNotionDocs({
    load: () => store.getState(SESSION_NOTION_STATE),
    save: (v) => store.setState(SESSION_NOTION_STATE, v),
  });
  const benchLinks = new SessionBenchLinks({
    load: () => store.getState(BENCH_SESSION_LINKS_STATE),
    save: (v) => store.setState(BENCH_SESSION_LINKS_STATE, v),
  });
  // The bench service is made further down (it needs the cockpit): read through it once it exists.
  const benchTools = new BenchAgentTools({
    link: (id) => benchLinks.get(id),
    state: (repoId, branch) => testBench.state(repoId, branch),
    relayUrl: `http://127.0.0.1:${env.DASHBOARD_PORT}`,
    liveSessions: () => liveSessionIds(),
    persist: secretGrants('cockpit.benchGrants'),
  });
  const notionTools = new NotionAgentTools({
    docs: notionDocs,
    sessionDocs: sessionNotion,
    connected: () => !!store.getGlobal().notion.token,
    relayUrl: `http://127.0.0.1:${env.DASHBOARD_PORT}`,
    liveSessions: () => liveSessionIds(),
    persist: secretGrants('cockpit.notionGrants'),
  });
  // The Notion connection of Settings (token or sign-in) in every agent session's env, so `nts` works there.
  const notionEnv = (): NotionEnv | null => {
    const n = store.getGlobal().notion;
    if (!n.token) return null;
    return {
      token: n.token,
      ...(n.dataSourceId ? { dataSourceId: n.dataSourceId } : {}),
      ...(n.version ? { version: n.version } : {}),
    };
  };
  const sessionFigma = new SessionFigmaLinks({
    load: () => store.getState(SESSION_FIGMA_STATE),
    save: (v) => store.setState(SESSION_FIGMA_STATE, v),
  });
  const sessions = new CockpitSessionService({
    host: cockpitHost,
    workspaces,
    log,
    bus,
    notifier,
    ai,
    accounts: agentAccounts,
    quiet: (id) => store.getState<string>(JARVIS_SESSION_STATE) === id,
    onAttachments: (a) => recordAttachments(app, a),
    preferredAgent: () => store.getGlobalStored().agentPreference,
    language: () => store.getGlobalStored().aiLanguage,
    agentModels: () => store.getGlobalStored().agentModels,
    claudeBackend: () => claudeBackendProfile(store),
    mrLinks: new MrSessionLinks({
      load: () => store.getState(MR_SESSION_LINKS_STATE),
      save: (v) => store.setState(MR_SESSION_LINKS_STATE, v),
    }),
    actionQueues: new ActionQueues({
      load: () => store.getState(ACTION_QUEUES_STATE),
      save: (v) => store.setState(ACTION_QUEUES_STATE, v),
    }),
    splits: new SessionSplits({
      load: () => store.getState(SESSION_SPLITS_STATE),
      save: (v) => store.setState(SESSION_SPLITS_STATE, v),
    }),
    splitTitles: {
      done: () => store.getState(SPLIT_TITLES_STATE) === true,
      markDone: () => store.setState(SPLIT_TITLES_STATE, true),
    },
    figma: figmaTools,
    meetings: meetingsTools,
    notion: notionTools,
    benchTools,
    benchLinks,
    benchFindings: async (repoId, branch) => (await testBench.state(repoId, branch)).findings,
    notionDocs: sessionNotion,
    notionReader: notionDocs,
    notionEnv,
    figmaLinks: sessionFigma,
    mrMentions: mrMentionsFor(app, workspaces),
    figmaRefs: new FigmaRefs({
      figma,
      links: sessionFigma,
      saveAttachment: (ref, group, name, data) =>
        cockpitHost.wsSaveAttachment(ref, group, name, data),
      ref: (workspaceId) => workspaces.ref(workspaceId),
      onAttachments: (a) => recordAttachments(app, a),
    }),
  });
  // A kept session paused by a restart still counts: its tools come back when it resumes.
  liveSessionIds = async () =>
    (await sessions.list()).filter((x) => x.state !== 'exited' || x.restorable).map((x) => x.id);
  // Files sent with AI chat questions (Ask AI, Explain, Create MR chat): Relay's data folder, never GitLab.
  const chatFiles = new ChatFileStore({ dir: join(resolveDataDir(env), 'chat-files') });
  const workflow = new CockpitWorkflowService({
    store: app,
    host: cockpitHost,
    workspaces,
    sessions,
    ready,
    config: store,
    http,
    log,
    ai,
    cardContent: new CardContentService({
      notion: NotionService.fromConfig(store, { http, store: app, log }),
      store: app,
      http,
      log,
    }),
    figma,
    notionDocs,
    notionNts: () => notionEnv() !== null,
    onAttachments: (a) => recordAttachments(app, a),
    bus,
    markInProgress: (cardId) => cardActions.markInProgress(cardId),
    chatFiles,
  });
  // Stacked bulk starts: a card waits for its parent card's branch to be pushed, then starts from it.
  const startQueue = new CardStartQueueService({ store: app, workflow, workspaces, log, bus });
  startQueue.start();
  // Saved "Ask AI" thread chats go 14 days after their MR merged or closed.
  const sweepThreadChats = () => {
    try {
      workflow.sweepThreadChats();
    } catch (e) {
      log.warn({ err: e }, 'thread chat sweep failed');
    }
  };
  sweepThreadChats();
  setInterval(sweepThreadChats, THREAD_CHAT_SWEEP_MS).unref();
  // "Before a session": a planning session waits for a card started ahead of it, then is rebased onto it.
  const sessionStacks = new SessionStacksService({
    store: app,
    state: {
      load: () => store.getState(SESSION_STACKS_STATE),
      save: (v) => store.setState(SESSION_STACKS_STATE, v),
    },
    host: cockpitHost,
    sessions,
    workflow,
    workspaces,
    log,
    bus,
  });
  sessionStacks.start();
  const reviewDiff = createDiffReader({
    config: store,
    cache: app,
    http,
    log,
    localDiff: (source, stackParent) => workspaces.localDiff(source, stackParent),
    workspaceForRepo: (repoId) => workspaces.forRepo(repoId),
    branchHeads: (repoId) => ready.stackHeads(repoId),
  });
  const reviewCommits = createCommitReader({ config: store, cache: app, http, log });
  const decks = new ReviewDeckService({
    store: app,
    log,
    ai,
    readDiff: reviewDiff,
    readCommits: reviewCommits,
    award: (deckId, diffSha, issues) => gamification.awardReviewDeck(deckId, diffSha, issues),
    sendToAgent: (workspaceId, prompt) => sessions.sendToAgent(workspaceId, prompt),
    prepareAgentBranch: (source) => workflow.prepareDeckBranch(source),
    localBranch: async (workspaceId) => {
      const w = workspaces.get(workspaceId);
      if (!w.repoId) return null;
      const st = await cockpitHost.wsStatus({ path: w.absPath, wsId: w.id });
      if (!st.branch || st.branch === w.defaultBase) return null;
      return { repoId: w.repoId, branch: st.branch, head: st.head };
    },
    repoOfWorkspace: (workspaceId) => {
      try {
        return workspaces.get(workspaceId).repoId ?? null;
      } catch {
        return null;
      }
    },
    onLocalReviewed: (workspaceId, base) => sessions.markTurnReviewed(workspaceId, base),
    openMrOf: (repoId, branch) =>
      app.db
        .select({ iid: mrs.iid })
        .from(mrs)
        .where(
          and(
            eq(mrs.repoId, repoId),
            eq(mrs.sourceBranch, branch),
            inArray(mrs.state, ['opened', 'locked']),
          ),
        )
        .get()?.iid ?? null,
  });
  const reviewAssist = new ReviewAssistService({
    log,
    ai,
    chatFiles,
    readDiff: reviewDiff,
    commitsOf: async (source) => {
      let range: { from: string; to: string } | null =
        source.kind === 'compare' ? { from: source.from, to: source.to } : null;
      if (source.kind === 'mr') {
        const mr = app.db
          .select({ from: mrs.targetBranch, to: mrs.sourceBranch })
          .from(mrs)
          .where(and(eq(mrs.repoId, source.repoId), eq(mrs.iid, source.iid)))
          .get();
        range = mr ?? null;
      }
      if (!range) return [];
      const r = await reviewCommits(source.repoId, range.from, range.to);
      return r.commits.map((c) => c.message);
    },
    sendToAgent: (workspaceId, prompt, attachments, opts) =>
      sessions.sendToAgent(workspaceId, prompt, {
        ...opts,
        ...(attachments ? { attachments } : {}),
      }),
    prepareAgentBranch: (source) => workflow.prepareDeckBranch(source),
  });
  // HEAD of a branch: a workspace that has it checked out, else the last pushed sha.
  const headOf = async (repoId: string, branch: string): Promise<string | null> => {
    for (const w of workspaces.list().filter((x) => x.repoId === repoId)) {
      const st = await cockpitHost.wsStatus({ path: w.absPath, wsId: w.id }).catch(() => null);
      if (st?.branch === branch && st.head) return st.head;
    }
    return ready.branchHeads(repoId).find((h) => h.branch === branch)?.sha ?? null;
  };
  // The flow needs the bench and the bench reads commits through the flow: bound late.
  let benchFlow: TestBenchFlow | null = null;
  const testBench = new TestBenchService({
    store: app,
    config: store,
    notion: NotionService.fromConfig(store, { http, store: app, log }),
    headOf,
    localCommits: (repoId, branch) =>
      benchFlow?.localCommits(repoId, branch) ?? Promise.resolve(null),
    bus,
    images: new FindingImageStore(join(resolveDataDir(env), 'testbench-findings')),
  });
  try {
    testBench.closeStuckParents();
  } catch (err) {
    log.warn({ err }, 'test bench: closing parents whose follow-ups are all closed failed');
  }
  const stackRestack = new StackRestackService({
    store: app,
    config: store,
    host: cockpitHost,
    workspaces,
    audit,
    dryRun: store,
    log,
    bus,
    resync: async (repoId, iids) => {
      const svc = GitlabService.forRepo(store, repoId, { http, store: app, log });
      for (const iid of iids) await svc.syncMr(iid).catch(() => undefined);
    },
  });
  stackRestack.watch();
  benchFlow = new TestBenchFlow({
    bench: testBench,
    config: store,
    host: cockpitHost,
    workspaces,
    prepareBranch: (repoId, branch, base) =>
      workflow.prepareDeckBranch({ kind: 'compare', repoId, from: base, to: branch }),
    sendToAgent: (workspaceId, prompt, opts) => sessions.sendToAgent(workspaceId, prompt, opts),
    figmaReady: (fileKeys) => figma.requireOpen(fileKeys),
    addFigma: (sessionId, links) => sessions.addFigma(sessionId, links),
    hasOpenMr: (repoId, branch) => ready.hasOpenMr(repoId, branch),
    stackedChildren: (repoId, branch) => stackedChildrenOf(app, repoId, branch),
    evidenceDir: join(resolveDataDir(env), 'testbench'),
    onAttachment: (a) =>
      recordAttachments(app, {
        group: a.group,
        workspaceId: a.workspaceId,
        kind: 'finding',
        refId: a.findingId,
      }),
  });
  // The phone is plugged into the Mac: through the agent in Docker, in-process otherwise.
  const devices = agent
    ? new RemoteDeviceHost(agent)
    : new LocalDeviceHost(
        new DeviceBridge({ log, scrcpyDir: join(resolveDataDir(env), 'scrcpy') }),
      );
  const evidenceDir = join(resolveDataDir(env), 'testbench');
  const cleanup = new CleanupService({
    store: app,
    config: store,
    host: cockpitHost,
    workspaces,
    sessions,
    audit,
    log,
    dataDir: resolveDataDir(env),
    clonesRoot: gitDeps.clonesRoot,
    chatHome: () => store.getState<string>(CHAT_HOME_STATE) ?? DEFAULT_CHAT_HOME,
  });
  const aiRun = new AiRunService({
    bench: testBench,
    config: store,
    host: cockpitHost,
    workspaces,
    sessions,
    devices,
    figma,
    notifier,
    prepareBranch: (repoId, branch, base) =>
      workflow.prepareDeckBranch({ kind: 'compare', repoId, from: base, to: branch }),
    // The agent's Claude session runs on the Mac, where the dashboard is published on loopback.
    benchUrl: `http://127.0.0.1:${env.DASHBOARD_PORT}`,
    evidenceDir,
    log,
  });
  const branches = new BranchesService({
    config: store,
    store: app,
    http,
    log,
    audit,
    host: cockpitHost,
    workspaces,
    sessions,
    workflow,
  });
  const chats = new ChatService({
    host: cockpitHost,
    sessions,
    getState: (name) => store.getState(name),
    setState: (name, value) => store.setState(name, value),
    bus,
  });
  const keyPoints = new KeyPointsService({
    ai,
    agentModels: () => store.getGlobalStored().agentModels,
    getState: (name) => store.getState(name),
    setState: (name, value) => store.setState(name, value),
  });
  // `@session:<label>` in a message: the mentioned session's digest, its summary kept until it has new turns.
  const sessionDigest = new SessionDigestService({
    ai,
    readLog: (id) => sessions.replayLog(id, 3_000),
    plans: (id) => keyPoints.view(id).plans,
    getState: (name) => store.getState(name),
    setState: (name, value) => store.setState(name, value),
  });
  sessions.setSessionDigest((target, workspace) => sessionDigest.digest(target, workspace));
  const jarvis = new JarvisSession({
    store: voiceStore,
    chats,
    sessions,
    log,
    notes: voiceStore.notes,
  });
  const dashboard = await buildDashboardApp({
    voice: { store: voiceStore, jarvis, remote: new VoiceRemote(agent) },
    anthropicKeyFromEnv: !!env.ANTHROPIC_API_KEY,
    reviewDesk,
    calendar,
    oauth,
    scripts,
    figmaTools,
    meetingsTools,
    notionDocs: { docs: notionDocs, tools: notionTools },
    meetingInsights,
    cockpit: {
      agentAccounts,
      modeSuggest: new ModeSuggestService({
        ai,
        agentModels: () => store.getGlobalStored().agentModels,
      }),
      keyPoints,
      testBench,
      branches,
      mrNext: new MrNextService({
        config: store,
        store: app,
        http,
        log,
        branchList: (repoId) => branches.list(repoId),
      }),
      testBenchFlow: benchFlow,
      benchAgentTools: benchTools,
      devices,
      figma,
      aiRun,
      evidenceDir,
      host: cockpitHost,
      ai,
      decks,
      reviewAssist,
      chatFiles,
      ready,
      workspaces,
      sessions,
      chats,
      workflow,
      startQueue,
      sessionStacks,
      stackRestack: { service: stackRestack, store: app },
      cleanup,
      chatStorage: new ChatStorageService({ host: cockpitHost, config: store, audit, bus }),
      mrCreate: new MrCreateService({
        chatFiles,
        config: store,
        store: app,
        audit,
        http,
        log,
        bus,
        branchHeads: (repoId) => ready.branchHeads(repoId),
        ai,
        deckReview: (source, diff) => decks.branchReview(source, diff),
        testGate: (repoId, branch) => testBench.gate(repoId, branch),
        squash: (repoId, branch, parent, opts) =>
          benchFlow!.squashForMr(repoId, branch, parent, opts),
        workingTree: (repoId, branch) => benchFlow!.workingTree(repoId, branch),
        markCompleted: (cardId) => cardActions.markCompleted(cardId),
      }),
    },
    store,
    audit,
    log,
    http,
    tokenIdentity,
    cache: app,
    bus,
    push,
    notifier,
    notifications: new NotificationCenter({
      config: store,
      store: app,
      bus,
      log,
      kpi,
      ready,
      sessions,
    }),
    release,
    builds,
    share,
    signing: new SigningFiles({ config: store, git, jobs: release.jobs, audit, log }),
    cardActions,
    kpi,
    reader: new ReaderService({ store: app, dataDir: resolveDataDir(env) }),
    gamification,
    getSyncStatus: () => poller.status(),
    refreshSync: () => engine.refreshNow(),
    port: env.DASHBOARD_PORT,
    uiDir: join(findRepoRoot(), 'apps', 'web', 'dist'),
    presets,
    relayBuild: new RelayBuildService({
      agent,
      production: env.NODE_ENV === 'production',
      log,
      workspaces,
      sessions,
    }),
    ...(env.NODE_ENV === 'production' ? {} : { devUiPort: 5173 }),
    tlsHosts: parseTlsHosts(env.DASHBOARD_TLS_HOSTS) ?? [],
    tlsUsers: parseTlsUsers(env.DASHBOARD_TLS_USERS),
  });
  const webhook = await buildWebhookApp({
    secrets: store,
    log,
    intake: webhooks,
    reviews: {
      secret: () => store.getReviewsWebhookSecret(false),
      onDelivery: (headers, payload) => {
        const h = headers['x-gitlab-event'];
        const norm = normalizeWebhook(typeof h === 'string' ? h : undefined, payload);
        if (norm.ok) reviewDesk.onWebhook(norm.event.projectId, norm.event, true);
      },
    },
  });

  const dashUrl = await listenDashboard(dashboard, {
    host: env.DASHBOARD_HOST,
    port: env.DASHBOARD_PORT,
  });
  const hookUrl = await listenWebhook(webhook, { host: env.WEBHOOK_HOST, port: env.WEBHOOK_PORT });
  log.info({ dashboard: dashUrl, webhook: hookUrl, dbFile }, 'listening');

  // Startup catch-up sync + schedule; deliberately not awaited (the UI serves the cache meanwhile).
  void poller.start();
  void tokenIdentity.start();
  kpi.start();
  ready.start();
  cleanup.start();
  reviewDesk.start();
  calendar.start();
  meetingInsights.start();
  oauth.start();

  const shutdown = (signal: string) => {
    log.info({ signal }, 'shutting down');
    // Stop taking deliveries first, let the one in progress finish, then the poller/engine, then the DB.
    void Promise.allSettled([dashboard.close(), webhook.close()])
      .then(() => gamification.close())
      .then(() => kpi.close())
      .then(() => ready.close())
      .then(() => cleanup.stop())
      .then(() => reviewDesk.stop())
      .then(() => calendar.stop())
      .then(() => meetingInsights.stop())
      .then(() => oauth.stop())
      .then(() => sessions.close())
      .then(() => figmaBridge.close())
      .then(() => webhooks.close())
      .then(() => notifier.close())
      .then(() => share.close())
      .then(() => builds.close())
      .then(() => release.close())
      .then(() => agent?.close())
      .then(() => poller.stop())
      .finally(() => {
        app.close();
        process.exit(0);
      });
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err: unknown) => {
  console.error('fatal:', (err as Error).message);
  process.exit(1);
});
