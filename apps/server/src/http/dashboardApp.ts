import type { ScriptConfigService } from '../services/scriptConfig';
import { registerScriptRoutes } from './routes/scripts';
import { registerSystemRoutes } from './routes/system';
import { registerRelayBuildRoutes } from './routes/relayBuild';
import type { RelayBuildService } from '../services/relayBuild/service';
import { NO_PRESETS, type LoadedPresets } from '../config/presets';
import type { ReviewDeskService } from '../services/reviewDesk';
import { registerReviewsRoutes } from './routes/reviews';
import { registerCalendarRoutes } from './routes/calendar';
import { registerOAuthRoutes } from './routes/oauth';
import { registerGitlabPickerRoutes } from './routes/gitlabPickers';
import { registerDriveSetupRoutes } from './routes/driveSetup';
import type { OAuthHub } from '../services/oauth/oauthHub';
import type { CalendarService } from '../services/calendar/calendarService';
import { registerNotionDocsRoutes } from './routes/notionDocs';
import type { NotionDocsService } from '../services/notionDocs';
import type { NotionAgentTools } from '../services/notionAgentTools';
import { registerFigmaAgentToolRoutes } from './routes/figmaAgentTools';
import { registerMeetingsAgentToolRoutes } from './routes/meetingsAgentTools';
import { registerRelayAgentToolRoutes } from './routes/relayAgentTools';
import { Proposals } from '../services/voice/proposals';
import { RelayAgentTools, type RelayApi } from '../services/relayAgentTools';
import type { MeetingsAgentTools } from '../services/calendar/meetingsAgentTools';
import type { MeetingInsights } from '../services/calendar/meetingInsights';
import type { FigmaAgentTools } from '../services/figma/agentTools';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import type { AuditWriter } from '../audit/auditLog';
import type { SyncStatus } from '@relay/shared';
import type { ConfigStore } from '../config/store';
import type { AppDb } from '../db';
import type { Logger } from '../util/logger';
import { installErrorHandling } from './errors';
import { findRepoRoot } from '../config/env';
import type { BuildQueue } from '../services/buildQueue';
import { CardActions } from '../services/cardActions';
import type { GamificationService } from '../services/gamificationService';
import type { KpiService } from '../services/kpiService';
import { HttpClient } from '../services/httpClient';
import { MrActions } from '../services/mrActions';
import { NotionService } from '../services/notionService';
import type { NotificationCenter } from '../services/notificationCenter';
import type { Notifier } from '../services/notifier';
import type { PushService } from '../services/pushService';
import type { ReleaseEngine } from '../services/releaseEngine';
import type { ShareService } from '../services/share';
import type { SigningFiles } from '../services/signingFiles';
import { UndoEngine } from '../services/undoEngine';
import { WebhookRegistry } from '../services/webhookRegistry';
import type { EventBus } from '../sync/eventBus';
import { registerBackupRoutes } from './routes/backup';
import { registerBuildRoutes } from './routes/builds';
import { previewBranchLister } from '../services/previewBranches';
import { registerBuildAiRoutes } from './routes/buildAi';
import { BuildDiagnoseService } from '../services/buildDiagnose';
import { registerSyncRefreshRoute } from './routes/syncRefresh';
import { registerConnectionTestRoutes } from './routes/connectionTests';
import { registerCardActionRoutes } from './routes/cardActions';
import { registerGamificationRoutes } from './routes/gamification';
import { registerKpiRoutes } from './routes/kpi';
import { registerReaderRoutes } from './routes/reader';
import type { ReaderService } from '../services/readerService';
import { registerMrActionRoutes } from './routes/mrActions';
import { registerPipelineRoutes } from './routes/pipelines';
import { CiService } from '../services/ciService';
import { registerPromoteRoutes } from './routes/promote';
import { PromoteService } from '../services/promote/promoteService';
import { PickRunner } from '../services/promote/pickRunner';
import { registerCockpitRoutes, type CockpitDeps } from './routes/cockpit';
import { registerAgentPinHook } from '../services/ai/agentPin';
import { registerMrRoutes } from './routes/mrs';
import { registerNotificationRoutes } from './routes/notifications';
import { registerPushRoutes } from './routes/push';
import { registerReleaseRoutes } from './routes/release';
import { registerReleaseJobRoutes } from './routes/releaseJobs';
import { registerRepoRoutes } from './routes/repos';
import type { TokenIdentity } from '../services/tokenIdentity';
import { registerReviewRoutes } from './routes/review';
import { registerSettingsRoutes } from './routes/settings';
import { registerApiKeyRoutes } from '../services/ai/apiKeys';
import { registerShareRoutes } from './routes/share';
import { registerMentionRootsRoutes } from './routes/mentionRoots';
import { registerVoiceRoutes } from './routes/voice';
import type { VoiceStore } from '../services/voice/voiceStore';
import type { JarvisSession } from '../services/voice/jarvisSession';
import type { VoiceRemote } from '../services/voice/remote';
import { registerShowcaseRoutes } from './routes/showcase';
import { registerSigningRoutes } from './routes/signing';
import { registerStateRoutes } from './routes/state';
import { registerSprintRoutes } from './routes/sprints';
import { registerSyncHealthRoutes } from './routes/syncHealth';
import { registerUndoRoutes } from './routes/undo';
import { registerWebhookHealthRoutes } from './routes/webhookHealth';
import { registerWebhookRoutes } from './routes/webhooks';
import { registerApkDownloads } from './apks';
import { registerBuildLogStream } from './buildLogStream';
import { installSecurity } from './security';
import { registerPtyStream } from './ptyStream';
import { registerStaticUi } from './staticUi';
import { registerEventStream } from './sse';

export interface DashboardAppOptions {
  store: ConfigStore;
  /** `ANTHROPIC_API_KEY` is set in `.env` (Settings > AI shows it as set, and cannot clear it). */
  anthropicKeyFromEnv?: boolean;
  audit: AuditWriter;
  log: Logger;
  /** The port this app will listen on (used for the Host/Origin allowlist). */
  port: number;
  /** Vite dev-server port to allow (dev only). */
  devUiPort?: number;
  /** Hostnames a local TLS reverse proxy serves the dashboard under (`DASHBOARD_TLS_HOSTS`). */
  tlsHosts?: readonly string[];
  /** Tailscale logins allowed through `tlsHosts` (`DASHBOARD_TLS_USERS`). */
  tlsUsers?: readonly string[];
  /** The built web app (`apps/web/dist`). When given and present, it is served here with an SPA fallback. */
  uiDir?: string;
  /** Outbound HTTP for connection tests (tests inject a MockAgent-backed client). */
  http?: HttpClient;
  /** Learns each repo token's GitLab user; re-run when a token changes. */
  tokenIdentity?: TokenIdentity;
  /** Base for relative Drive key paths; default = the repo root. */
  rootDir?: string;
  now?: () => number;
  /** Local cache DB; when given, `GET /api/state` is served. */
  cache?: AppDb;
  /** Live sync status for the snapshot (the poller's `status`). */
  getSyncStatus?: () => SyncStatus;
  /** When given, `POST /api/sync/refresh` is served. */
  refreshSync?: () => Promise<unknown>;
  /** When given, `GET /api/events` (SSE) is served from it. */
  bus?: EventBus;
  /** Web Push + notifier: when both are given, `/api/push/*` is served. */
  push?: PushService;
  notifier?: Notifier;
  /** When given, `/api/notifications*` is served. */
  notifications?: NotificationCenter;
  /** Edition presets, reported by `GET /api/system`. */
  presets?: LoadedPresets;
  /** "Rebuild Relay": when given, `/api/relay-build*` is served. */
  relayBuild?: RelayBuildService;
  /** When given, the release job routes are served. */
  release?: ReleaseEngine;
  /** When given, the build routes, their log stream and `/apks/*` are served. */
  builds?: BuildQueue;
  /** Needed with `builds`: Drive upload and Share to QA. */
  share?: ShareService;
  /** When given, `/api/builds/signing/*` is served. */
  signing?: SigningFiles;
  /** The instance a release's NOTION step also writes through. Made here when not given. */
  cardActions?: CardActions;
  /** When given (with `cache`), the KPI routes are served. */
  kpi?: KpiService;
  /** When given, `/api/reader*` (the Reader library) is served. */
  reader?: ReaderService;
  /** When given (with `cache`), `GET /api/gamification` is served. */
  gamification?: GamificationService;
  /** Mobile Dev Cockpit (AI, review deck, workspaces, sessions). Private listener only. */
  cockpit?: CockpitDeps;
  /** Reviews desk (absent in tests = no Reviews routes). */
  reviewDesk?: ReviewDeskService;
  /** Google Calendar meetings (absent in tests = no calendar routes). */
  calendar?: CalendarService;
  /** "Connect" sign-ins (absent in tests = no OAuth routes). */
  oauth?: OAuthHub;
  /** Release script settings (absent in tests = no routes). */
  scripts?: ScriptConfigService;
  /** The agents' Figma bridge tools (absent in tests = no routes). */
  figmaTools?: FigmaAgentTools;
  meetingsTools?: MeetingsAgentTools;
  /** The voice assistant's data folder and settings (absent in tests = no voice routes). */
  voice?: { store: VoiceStore; jarvis?: JarvisSession; remote?: VoiceRemote };
  /** Notion docs for agents: the picker's search and the read-only notion tools (absent in tests = no routes). */
  notionDocs?: { docs: NotionDocsService; tools: NotionAgentTools };
  /** Meeting brief / follow-up (absent in tests = those routes answer 404). */
  meetingInsights?: MeetingInsights;
  /** SSE tuning (tests / ops); defaults in `http/sse.ts`. */
  sse?: { heartbeatMs?: number; maxClients?: number };
}

/**
 * PRIVATE listener (127.0.0.1:3000). Never exposed through ngrok.
 * Serves the API and, with `uiDir`, the built UI (`/api/state` needs `cache`, `/api/events` needs `bus`).
 */
export async function buildDashboardApp(opts: DashboardAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    loggerInstance: opts.log as FastifyBaseLogger,
    bodyLimit: 1024 * 1024,
    requestTimeout: 30_000,
    disableRequestLogging: true,
  });
  installErrorHandling(app);
  // The voice assistant's route catalog (`api_routes`): every API route as it is registered.
  const apiRoutes: { method: string; url: string }[] = [];
  app.addHook('onRoute', (r) => {
    if (!r.url.startsWith('/api/')) return;
    for (const m of [r.method].flat()) apiRoutes.push({ method: String(m), url: r.url });
  });
  // The agent picked next to a text box (`x-relay-agent`) follows the request into every AI call it makes.
  registerAgentPinHook(app);
  installSecurity(app, {
    port: opts.port,
    ...(opts.devUiPort ? { devUiPort: opts.devUiPort } : {}),
    ...(opts.tlsHosts?.length ? { tlsHosts: opts.tlsHosts, tlsUsers: opts.tlsUsers ?? [] } : {}),
  });
  if (opts.uiDir) registerStaticUi(app, { uiDir: opts.uiDir, log: opts.log });

  app.get('/api/health', async () => ({ ok: true }));
  if (opts.bus) {
    registerEventStream(app, {
      bus: opts.bus,
      log: opts.log,
      ...(opts.now ? { now: opts.now } : {}),
      ...(opts.sse?.heartbeatMs ? { heartbeatMs: opts.sse.heartbeatMs } : {}),
      ...(opts.sse?.maxClients ? { maxClients: opts.sse.maxClients } : {}),
    });
  }
  if (opts.push && opts.notifier) {
    registerPushRoutes(app, { push: opts.push, notifier: opts.notifier });
  }
  if (opts.notifications) registerNotificationRoutes(app, { center: opts.notifications });
  if (opts.release) {
    registerReleaseJobRoutes(app, { engine: opts.release });
    registerPtyStream(app, { engine: opts.release, log: opts.log });
  }
  if (opts.builds && opts.share) {
    registerBuildRoutes(app, {
      builds: opts.builds,
      share: opts.share,
      store: opts.store,
      ...(opts.cache
        ? {
            cache: opts.cache,
            previewBranches: previewBranchLister({
              config: opts.store,
              cache: opts.cache,
              http: opts.http ?? new HttpClient({ log: opts.log }),
              log: opts.log,
              builds: opts.builds,
            }),
          }
        : {}),
    });
    if (opts.cockpit && opts.cache) {
      // "Analyze with AI" needs the AI service, which comes with the Cockpit.
      const c = opts.cockpit;
      registerBuildAiRoutes(app, {
        builds: opts.builds,
        diagnose: new BuildDiagnoseService({
          builds: opts.builds,
          ai: c.ai,
          config: opts.store,
          cache: opts.cache,
        }),
        store: opts.store,
        cache: opts.cache,
        audit: opts.audit,
        log: opts.log,
        http: opts.http ?? new HttpClient({ log: opts.log }),
        cockpit: { workflow: c.workflow, workspaces: c.workspaces, sessions: c.sessions },
      });
    }
    registerShareRoutes(app, { share: opts.share });
    registerBuildLogStream(app, { builds: opts.builds });
    registerApkDownloads(app, { apksDir: opts.builds.apksDir });
  }
  if (opts.signing) registerSigningRoutes(app, { signing: opts.signing });
  if (opts.cockpit) registerCockpitRoutes(app, opts.cockpit);
  registerSettingsRoutes(app, opts);
  registerShowcaseRoutes(app, { store: opts.store });
  if (opts.voice) registerVoiceRoutes(app, { ...opts.voice, audit: opts.audit });
  registerMentionRootsRoutes(app, {
    store: opts.store,
    audit: opts.audit,
    defaults:
      opts.cockpit?.host && 'roots' in opts.cockpit.host
        ? (opts.cockpit.host as { roots: readonly string[] }).roots
        : null,
  });
  registerApiKeyRoutes(app, {
    store: opts.store,
    anthropicFromEnv: opts.anthropicKeyFromEnv === true,
    audit: (provider, set) =>
      opts.audit.write({
        actor: 'user',
        action: 'settings.update',
        targetType: 'settings',
        targetId: `ai.${provider}.key`,
        before: null,
        after: { keySet: set },
      }),
  });
  registerRepoRoutes(app, opts);
  registerConnectionTestRoutes(app, {
    store: opts.store,
    http: opts.http ?? new HttpClient({ log: opts.log }),
    rootDir: opts.rootDir ?? findRepoRoot(),
    ...(opts.now ? { now: opts.now } : {}),
  });
  registerDriveSetupRoutes(app, {
    store: opts.store,
    http: opts.http ?? new HttpClient({ log: opts.log }),
    rootDir: opts.rootDir ?? findRepoRoot(),
  });
  if (opts.cache) {
    registerStateRoutes(app, {
      store: opts.store,
      cache: opts.cache,
      ...(opts.getSyncStatus ? { getSyncStatus: opts.getSyncStatus } : {}),
      ...(opts.now ? { now: opts.now } : {}),
    });
    registerSprintRoutes(app, {
      store: opts.store,
      cache: opts.cache,
      ...(opts.now ? { now: opts.now } : {}),
    });
    registerSyncHealthRoutes(app, {
      store: opts.store,
      cache: opts.cache,
      ...(opts.now ? { now: opts.now } : {}),
    });
    registerReleaseRoutes(app, {
      store: opts.store,
      cache: opts.cache,
      ...(opts.now ? { now: opts.now } : {}),
    });
    registerMrRoutes(app, {
      store: opts.store,
      cache: opts.cache,
      http: opts.http ?? new HttpClient({ log: opts.log }),
      log: opts.log,
      ...(opts.cockpit ? { branchHeads: (r: string) => opts.cockpit!.ready.branchHeads(r) } : {}),
      ...(opts.now ? { now: opts.now } : {}),
    });
    registerReviewRoutes(app, {
      store: opts.store,
      cache: opts.cache,
      http: opts.http ?? new HttpClient({ log: opts.log }),
      log: opts.log,
      ...(opts.cockpit ? { branchHeads: (r: string) => opts.cockpit!.ready.stackHeads(r) } : {}),
      ...(opts.now ? { now: opts.now } : {}),
    });
    const http = opts.http ?? new HttpClient({ log: opts.log });
    const mrActions = new MrActions({
      config: opts.store,
      audit: opts.audit,
      store: opts.cache,
      http,
      log: opts.log,
      ...(opts.bus ? { bus: opts.bus } : {}),
      ...(opts.now ? { now: opts.now } : {}),
      ...(opts.cockpit
        ? {
            branchHeads: (repoId: string) =>
              Promise.resolve(opts.cockpit!.ready.branchHeads(repoId)),
          }
        : {}),
    });
    const cardActions =
      opts.cardActions ??
      new CardActions({
        config: opts.store,
        audit: opts.audit,
        store: opts.cache,
        notion: NotionService.fromConfig(opts.store, { http, store: opts.cache, log: opts.log }),
        log: opts.log,
        ...(opts.bus ? { bus: opts.bus } : {}),
        ...(opts.now ? { now: opts.now } : {}),
      });
    // One undo engine, one handler per undoable audit action.
    const undo = new UndoEngine(opts.audit, opts.now);
    undo.register(mrActions.resolveUndoHandler);
    undo.register(cardActions.statusUndoHandler);
    undo.register(cardActions.bulkUndoHandler);
    if (opts.kpi) {
      undo.register(opts.kpi.assignedAtUndoHandler);
      registerKpiRoutes(app, { kpi: opts.kpi });
    }
    if (opts.reader) registerReaderRoutes(app, { reader: opts.reader });
    if (opts.gamification) registerGamificationRoutes(app, { gamification: opts.gamification });
    registerMrActionRoutes(app, { actions: mrActions });
    const promote = new PromoteService({
      config: opts.store,
      audit: opts.audit,
      http,
      log: opts.log,
      ...(opts.bus ? { bus: opts.bus } : {}),
    });
    const ci = new CiService({
      isDeployJob: (repoId, name) => promote.isDeployJob(repoId, name),
      config: opts.store,
      audit: opts.audit,
      http,
      log: opts.log,
      ...(opts.bus ? { bus: opts.bus } : {}),
      ...(opts.notifier ? { notifier: opts.notifier } : {}),
    });
    const builds = opts.builds;
    const runner = new PickRunner({
      config: opts.store,
      audit: opts.audit,
      log: opts.log,
      promote,
      ship: {
        runPipeline: async (repoId, ref) => {
          const out = await ci.runPipeline(repoId, ref, []);
          return { dryRun: out.dryRun, pipeline: out.pipeline };
        },
        ...(builds
          ? {
              build: async (input: Parameters<BuildQueue['enqueue']>[0]) => {
                const job = await builds.enqueue(input);
                return { id: job.id };
              },
            }
          : {}),
      },
      ...(opts.bus ? { bus: opts.bus } : {}),
      ...(opts.cockpit
        ? {
            cockpit: {
              host: opts.cockpit.host,
              workspaces: opts.cockpit.workspaces,
              sessions: opts.cockpit.sessions,
            },
          }
        : {}),
    });
    registerPromoteRoutes(app, { promote, runner });
    registerPipelineRoutes(app, { ci });
    if (opts.reviewDesk) registerReviewsRoutes(app, { desk: opts.reviewDesk, audit: opts.audit });
    if (opts.calendar)
      registerCalendarRoutes(app, {
        calendar: opts.calendar,
        audit: opts.audit,
        ai: opts.cockpit?.ai,
        insights: opts.meetingInsights,
      });
    if (opts.oauth)
      registerOAuthRoutes(app, { oauth: opts.oauth, store: opts.store, http, audit: opts.audit });
    registerGitlabPickerRoutes(app, { oauth: opts.oauth, store: opts.store, http });
    if (opts.scripts) registerScriptRoutes(app, { scripts: opts.scripts, audit: opts.audit });
    if (opts.figmaTools) registerFigmaAgentToolRoutes(app, opts.figmaTools);
    if (opts.meetingsTools) registerMeetingsAgentToolRoutes(app, opts.meetingsTools);
    if (opts.meetingsTools && opts.cockpit) {
      // The voice assistant's own tools call Relay's routes in-process, as the page would.
      const meetings = opts.meetingsTools;
      const sessions = opts.cockpit.sessions;
      const call = async (
        method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
        url: string,
        body?: unknown,
      ): Promise<unknown> => {
        const res = await app.inject({
          method,
          url,
          headers: { host: `127.0.0.1:${opts.port}`, 'x-requested-with': 'relay' },
          ...(body === undefined ? {} : { payload: body as object }),
        });
        if (res.statusCode >= 400) {
          let msg = res.body;
          try {
            msg = (JSON.parse(res.body) as { message?: string }).message ?? msg;
          } catch {
            /* not JSON */
          }
          throw new Error(`${url} failed (${res.statusCode}): ${msg.slice(0, 200)}`);
        }
        return res.body ? JSON.parse(res.body) : {};
      };
      const api: RelayApi = {
        get: (u) => call('GET', u),
        post: (u, b, m) => call(m ?? 'POST', u, b ?? {}),
        request: (m, u, b) => call(m, u, b),
      };
      registerRelayAgentToolRoutes(
        app,
        new RelayAgentTools({
          api,
          authorize: async (t) => void (await meetings.relayGrant(t)),
          readChatLog: (id) => sessions.replayLog(id, 800),
          // The voice assistant asks for the yes; without it a proposal is simply never run.
          proposals: opts.voice?.jarvis?.proposals ?? new Proposals(),
          ...(opts.voice?.jarvis ? { navigation: opts.voice.jarvis.navigation } : {}),
          ...(opts.voice?.jarvis ? { effects: opts.voice.jarvis.effects } : {}),
          ...(opts.voice?.jarvis ? { openPage: opts.voice.jarvis.openPage } : {}),
          ...(opts.voice
            ? {
                selfChatId: () => opts.voice?.store.getJarvisSessionId(),
                confirmAnswers: () => opts.voice?.store.getSettings().confirmAnswers === true,
                notes: opts.voice.store.notes,
                quiets: opts.voice.store.quiets,
              }
            : {}),
          routes: () => apiRoutes,
        }),
      );
    }
    if (opts.notionDocs) registerNotionDocsRoutes(app, opts.notionDocs);
    registerSystemRoutes(app, opts.presets ?? NO_PRESETS);
    if (opts.relayBuild)
      registerRelayBuildRoutes(app, { relayBuild: opts.relayBuild, audit: opts.audit });
    registerCardActionRoutes(app, { actions: cardActions });
    registerUndoRoutes(app, { undo, audit: opts.audit, cache: opts.cache });
    registerWebhookHealthRoutes(app, {
      store: opts.store,
      cache: opts.cache,
      http,
      ...(opts.now ? { now: opts.now } : {}),
    });
    registerBackupRoutes(app, {
      store: opts.store,
      audit: opts.audit,
      cache: opts.cache,
      ...(opts.calendar ? { calendar: opts.calendar } : {}),
      ...(opts.cockpit ? { workspaces: opts.cockpit.workspaces } : {}),
      ...(opts.now ? { now: opts.now } : {}),
    });
    if (opts.refreshSync) {
      registerSyncRefreshRoute(app, {
        refresh: opts.refreshSync,
        ...(opts.now ? { now: opts.now } : {}),
      });
    }
    registerWebhookRoutes(app, {
      webhooks: new WebhookRegistry({
        config: opts.store,
        audit: opts.audit,
        store: opts.cache,
        http: opts.http ?? new HttpClient({ log: opts.log }),
        log: opts.log,
      }),
    });
  }
  return app;
}
