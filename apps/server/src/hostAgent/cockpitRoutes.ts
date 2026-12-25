import type { RestackManualOp } from '../services/cockpit/restackManualOps';
import { PickOpSchema } from '@relay/shared';
import {
  AccountOpSchema,
  AccountRunSchema,
  ChatFsOpSchema,
  ChatStorageOpSchema,
  ChatProjectIdSchema,
  SessionAccountPlanSchema,
  SessionLadderStepSchema,
  SessionBranchCheckSchema,
  SessionBranchRequestSchema,
  CliKindSchema,
  HermesOpSchema,
  MODEL_ID_RE,
  ClaudeBackendProfileSchema,
  SessionKindSchema,
  FigmaToolsProfileSchema,
  MeetingsToolsProfileSchema,
  NotionToolsProfileSchema,
  BenchToolsProfileSchema,
  NotionEnvSchema,
  FlavorSchema,
  FlutterRunModeSchema,
  TestRunProfileSchema,
  WebScriptSchema,
} from '@relay/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { AI_IMAGE_TYPES, CockpitHostError } from '../services/cockpit/host';
import { MENTION_ROOTS_MAX } from '../services/cockpit/mentionRoots';
import { BUILD_DIRS } from '../services/cockpit/wsCleanup';
import type { LocalCockpitHost } from '../services/cockpit/localHost';

/**
 * The host agent's cockpit routes. Same bearer token as every agent route (checked in the
 * agent's `onRequest`); the agent binds to 127.0.0.1 only. Each route is a thin shell over `LocalCockpitHost`.
 */

const AiSchema = z.object({
  prompt: z.string().min(1).max(2_000_000),
  model: z.string().regex(MODEL_ID_RE),
  engine: CliKindSchema.optional(),
  effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional(),
  account: AccountRunSchema.optional(),
  timeoutMs: z
    .number()
    .int()
    .min(1_000)
    .max(10 * 60_000),
  images: z
    .array(
      z.object({
        mediaType: z.enum(AI_IMAGE_TYPES),
        dataBase64: z
          .string()
          .regex(/^[A-Za-z0-9+/=]+$/)
          .max(6_000_000),
      }),
    )
    .max(10)
    .optional(),
});

const RefSchema = z.object({
  path: z.string().min(1).max(1024),
  wsId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
});
const RelSchema = z.string().min(1).max(1024);
const WsSchemas = {
  validate: z.object({ ref: RefSchema }),
  'agent-rules': z.object({ ref: RefSchema }),
  status: z.object({ ref: RefSchema }),
  run: z.object({ ref: RefSchema, command: z.string().min(1).max(4000) }),
  'list-branches': z.object({ ref: RefSchema }),
  'delete-branch': z.object({
    ref: RefSchema,
    branch: z.string().min(1).max(255),
    force: z.boolean(),
  }),
  fetch: z.object({ ref: RefSchema }),
  tree: z.object({ ref: RefSchema }),
  checkpoint: z.object({ ref: RefSchema }),
  diff: z.object({
    ref: RefSchema,
    mode: z.enum(['working', 'branch', 'turn']),
    base: z.string().max(200).optional(),
  }),
  read: z.object({ ref: RefSchema, rel: RelSchema }),
  write: z.object({
    ref: RefSchema,
    rel: RelSchema,
    content: z.string().max(1024 * 1024),
    expectedHash: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .nullable(),
  }),
  devices: z.object({ ref: RefSchema }),
  'run-targets': z.object({ ref: RefSchema }),
  integrity: z.object({ ref: RefSchema }),
  'start-branch': z.object({
    ref: RefSchema,
    branch: z.string().min(1).max(255),
    base: z.string().min(1).max(255),
    replace: z.boolean().optional(),
    existing: z.enum(['replace', 'reuse']).optional(),
  }),
  'checkout-branch': z.object({ ref: RefSchema, branch: z.string().min(1).max(255) }),
  'clean-tree': z.object({ ref: RefSchema, clean: z.enum(['stash', 'discard']) }),
  commit: z.object({
    ref: RefSchema,
    message: z.string().max(10_000).optional(),
    amend: z.boolean(),
    base: z.string().min(1).max(262),
  }),
  'add-worktree': z.object({
    ref: RefSchema,
    branch: z.string().min(1).max(255),
    base: z.string().min(1).max(255),
    existing: z.enum(['replace', 'reuse']).optional(),
  }),
  'remove-worktree': z.object({ ref: RefSchema, path: z.string().min(1).max(1024) }),
  log: z.object({ ref: RefSchema, base: z.string().min(1).max(262) }),
  pick: z.object({ ref: RefSchema, op: PickOpSchema }),
  'rebase-onto': z.object({ ref: RefSchema, parent: z.string().min(1).max(255) }),
  'restack-manual': z.object({
    ref: RefSchema,
    op: z.discriminatedUnion('action', [
      z.object({
        action: z.literal('start'),
        branch: z.string().min(1).max(255),
        onto: z.string().min(1).max(255),
        oldBase: z
          .string()
          .regex(/^[0-9a-f]{7,64}$/i)
          .optional(),
      }),
      ...(['status', 'continue', 'skip', 'abort', 'push', 'check', 'commitFix'] as const).map((a) =>
        z.object({ action: z.literal(a), branch: z.string().min(1).max(255) }),
      ),
      z.object({
        action: z.literal('show'),
        branch: z.string().min(1).max(255),
        file: z.string().min(1).max(1024),
      }),
      z.object({
        action: z.literal('resolved'),
        branch: z.string().min(1).max(255),
        file: z.string().min(1).max(1024),
      }),
      z.object({
        action: z.literal('take'),
        branch: z.string().min(1).max(255),
        file: z.string().min(1).max(1024),
        side: z.enum(['ours', 'theirs']),
      }),
      z.object({
        action: z.literal('save'),
        branch: z.string().min(1).max(255),
        file: z.string().min(1).max(1024),
        content: z.string().max(2_000_000),
      }),
    ]),
  }),
  'restack-children': z.object({
    ref: RefSchema,
    req: z.object({
      parent: z.string().min(1).max(255),
      links: z
        .array(
          z.object({
            branch: z.string().min(1).max(255),
            on: z.string().min(1).max(255),
            oldBase: z.string().regex(/^[0-9a-f]{7,64}$/i),
          }),
        )
        .min(1)
        .max(20),
    }),
  }),
  'squash-for-mr': z.object({
    ref: RefSchema,
    branch: z.string().min(1).max(255),
    base: z.string().min(1).max(262),
    restack: z.boolean().optional(),
  }),
  'cleanup-facts': z.object({ ref: RefSchema, base: z.string().min(1).max(200) }),
  'cleanup-apply': z.object({
    ref: RefSchema,
    base: z.string().min(1).max(200),
    items: z
      .array(
        z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('attachment'), group: z.string().min(1).max(120) }),
          z.object({
            kind: z.literal('ref'),
            name: z.string().min(1).max(400),
            sha: z.string().regex(/^[0-9a-f]{40,64}$/),
          }),
          z.object({
            kind: z.literal('branch'),
            name: z.string().min(1).max(255),
            tip: z.string().regex(/^[0-9a-f]{40,64}$/),
            force: z.boolean(),
          }),
          z.object({ kind: z.literal('build'), rel: z.enum(BUILD_DIRS) }),
          z.object({ kind: z.literal('prune') }),
        ]),
      )
      .max(2_000),
  }),
  'save-attachment': z.object({
    ref: RefSchema,
    group: z.string().regex(/^[0-9a-f]{8,64}$/i),
    name: z.string().min(1).max(255),
    // 5 MB file (the HTTP client's cap) as base64.
    dataBase64: z
      .string()
      .min(1)
      .max(7 * 1024 * 1024),
  }),
  'read-attachment': z.object({ ref: RefSchema, path: z.string().min(1).max(4096) }),
  'launch-emulator': z.object({
    ref: RefSchema,
    emulatorId: z.string().regex(/^[A-Za-z0-9._:-]{1,120}$/),
  }),
};

const SessionStart = z.object({
  testRun: TestRunProfileSchema.optional(),
  figma: FigmaToolsProfileSchema.optional(),
  meetings: MeetingsToolsProfileSchema.optional(),
  notion: NotionToolsProfileSchema.optional(),
  bench: BenchToolsProfileSchema.optional(),
  notionEnv: NotionEnvSchema.optional(),
  claudeBackend: ClaudeBackendProfileSchema.optional(),
  accounts: SessionAccountPlanSchema.optional(),
  ref: RefSchema,
  kind: SessionKindSchema,
  script: WebScriptSchema.optional(),
  deviceId: z
    .string()
    .regex(/^[A-Za-z0-9._:-]{1,120}$/)
    .optional(),
  flavor: FlavorSchema.optional(),
  mode: FlutterRunModeSchema.default('debug'),
  ios: z.boolean().default(false),
  model: z
    .string()
    .regex(/^[a-z0-9.-]{1,64}$/i)
    .optional(),
  execModel: z
    .string()
    .regex(/^[a-z0-9.-]{1,64}$/i)
    .optional(),
  execEffort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).optional(),
  execSwitch: z.enum(['ask', 'auto']).optional(),
  planPermissions: z.enum(['ask', 'allow']).optional(),
  title: z.string().max(300).optional(),
  cardId: z.string().max(64).optional(),
  chat: z
    .object({
      projectId: ChatProjectIdSchema.optional(),
      pinned: z.boolean().optional(),
      titleSource: z.enum(['draft', 'auto', 'user']).optional(),
    })
    .optional(),
  cols: z.number().int().min(20).max(500),
  rows: z.number().int().min(5).max(200),
});
const SessionId = z.object({ id: z.string().regex(/^[0-9a-f-]{36}$/) });
const SessionUpdateBody = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  seen: z.literal(true).optional(),
  titleSource: z.enum(['draft', 'auto', 'user']).optional(),
  chat: z
    .object({
      projectId: ChatProjectIdSchema.nullable().optional(),
      pinned: z.boolean().optional(),
      titleSource: z.enum(['draft', 'auto', 'user']).optional(),
    })
    .optional(),
});
const FigmaWriteBody = z.object({ write: z.boolean() }).strict();
const Input = z.object({
  data: z
    .string()
    .min(1)
    .max(64 * 1024),
});
const Resize = z.object({
  cols: z.number().int().min(20).max(500),
  rows: z.number().int().min(5).max(200),
});

export async function sendHostError(reply: FastifyReply, e: unknown): Promise<FastifyReply> {
  if (e instanceof CockpitHostError) {
    return reply.code(e.status).send({
      error: e.message,
      code: e.code,
      ...(e.details !== undefined ? { details: e.details } : {}),
    });
  }
  return reply.code(500).send({ error: (e as Error).message ?? 'error', code: 'internal' });
}

export function registerCockpitAgentRoutes(app: FastifyInstance, host: LocalCockpitHost): void {
  app.get('/v1/cockpit/health', async (req) =>
    host.health((req.query as { refresh?: string } | undefined)?.refresh === '1'),
  );

  app.get('/v1/cockpit/agent-models', async (req) =>
    host.agentModels((req.query as { refresh?: string } | undefined)?.refresh === '1'),
  );

  app.get('/v1/cockpit/agent-usage', async (req) =>
    host.agentUsage((req.query as { refresh?: string } | undefined)?.refresh === '1'),
  );

  app.post('/v1/cockpit/pick-folder', async (_req, reply) => {
    try {
      return await host.pickFolder();
    } catch (e) {
      return sendHostError(reply, e);
    }
  });

  // `@` mentions of local files: confined to the dashboard's mention folders, else the agent's workspace roots.
  const MentionRoots = z.array(z.string().min(1).max(1000)).max(MENTION_ROOTS_MAX).optional();
  app.post('/v1/cockpit/fs/list', async (req, reply) => {
    const p = z
      .object({ dir: z.string().min(1).max(1000), roots: MentionRoots })
      .safeParse(req.body);
    if (!p.success) return reply.code(422).send({ error: 'invalid request', code: 'validation' });
    try {
      return await host.fsList(p.data.dir, p.data.roots);
    } catch (e) {
      return sendHostError(reply, e);
    }
  });

  app.post('/v1/cockpit/fs/read', async (req, reply) => {
    const p = z
      .object({ path: z.string().min(1).max(1000), roots: MentionRoots })
      .safeParse(req.body);
    if (!p.success) return reply.code(422).send({ error: 'invalid request', code: 'validation' });
    try {
      return await host.fsReadText(p.data.path, p.data.roots);
    } catch (e) {
      return sendHostError(reply, e);
    }
  });

  // Workspaces: every call re-validates the path against the agent's roots.
  app.post<{ Params: { op: string } }>(
    '/v1/cockpit/ws/:op',
    { bodyLimit: 8 * 1024 * 1024 },
    async (req, reply) => {
      const op = req.params.op as keyof typeof WsSchemas;
      const schema = WsSchemas[op];
      if (!schema) return reply.code(404).send({ error: 'unknown op', code: 'not_found' });
      const p = schema.safeParse(req.body);
      if (!p.success) return reply.code(422).send({ error: 'invalid request', code: 'validation' });
      const b = p.data as z.infer<(typeof WsSchemas)['write']> &
        z.infer<(typeof WsSchemas)['diff']> &
        z.infer<(typeof WsSchemas)['launch-emulator']> &
        z.infer<(typeof WsSchemas)['start-branch']> &
        z.infer<(typeof WsSchemas)['add-worktree']> &
        z.infer<(typeof WsSchemas)['clean-tree']> &
        z.infer<(typeof WsSchemas)['commit']> &
        z.infer<(typeof WsSchemas)['run']> &
        z.infer<(typeof WsSchemas)['save-attachment']> &
        z.infer<(typeof WsSchemas)['read-attachment']> &
        z.infer<(typeof WsSchemas)['squash-for-mr']> &
        z.infer<(typeof WsSchemas)['pick']> &
        z.infer<(typeof WsSchemas)['rebase-onto']> &
        z.infer<(typeof WsSchemas)['restack-children']> &
        z.infer<(typeof WsSchemas)['restack-manual']> &
        z.infer<(typeof WsSchemas)['cleanup-apply']> &
        z.infer<(typeof WsSchemas)['remove-worktree']> &
        z.infer<(typeof WsSchemas)['delete-branch']>;
      try {
        switch (op) {
          case 'validate':
            return await host.wsValidate(b.ref);
          case 'agent-rules':
            await host.wsEnsureAgentRules(b.ref);
            return { ok: true };
          case 'status':
            return await host.wsStatus(b.ref);
          case 'run':
            if (!host.wsRun)
              return reply.code(404).send({ error: 'unknown op', code: 'not_found' });
            return await host.wsRun(b.ref, b.command);
          case 'list-branches':
            return await host.wsListBranches(b.ref);
          case 'delete-branch':
            return await host.wsDeleteBranch(b.ref, b.branch, b.force);
          case 'fetch':
            return { fetchFailed: await host.wsFetch(b.ref) };
          case 'tree':
            return await host.wsTree(b.ref);
          case 'checkpoint':
            return await host.wsCheckpoint(b.ref);
          case 'diff':
            return await host.wsDiff(b.ref, b.mode, b.base);
          case 'read':
            return await host.wsReadFile(b.ref, b.rel);
          case 'write':
            return await host.wsWriteFile(b.ref, b.rel, b.content, b.expectedHash);
          case 'devices':
            return await host.flutterDevices(b.ref);
          case 'run-targets':
            return await host.flutterRunTargets(b.ref);
          case 'launch-emulator':
            await host.flutterLaunchEmulator(b.ref, b.emulatorId);
            return { ok: true };
          case 'integrity':
            return await host.wsIntegrity(b.ref);
          case 'start-branch':
            return await host.wsStartBranch(
              b.ref,
              b.branch,
              b.base,
              b.existing ?? (b.replace ? 'replace' : undefined),
            );
          case 'checkout-branch':
            return await host.wsCheckoutBranch(b.ref, b.branch);
          case 'clean-tree':
            return await host.wsCleanTree(b.ref, b.clean);
          case 'commit':
            return await host.wsCommit(b.ref, { message: b.message, amend: b.amend, base: b.base });
          case 'add-worktree':
            return await host.wsAddWorktree(b.ref, b.branch, b.base, b.existing);
          case 'remove-worktree':
            await host.wsRemoveWorktree(b.ref, b.path);
            return { ok: true };
          case 'log':
            return await host.wsLog(b.ref, b.base);
          case 'squash-for-mr':
            return await host.wsSquashForMr(b.ref, b.branch, b.base, { restack: b.restack });
          case 'pick':
            if (!host.wsPick)
              return reply.code(404).send({ error: 'unknown op', code: 'not_found' });
            return await host.wsPick(b.ref, b.op);
          case 'rebase-onto':
            if (!host.wsRebaseOnto)
              return reply.code(404).send({ error: 'unknown op', code: 'not_found' });
            return await host.wsRebaseOnto(b.ref, b.parent);
          case 'restack-children':
            if (!host.wsRestackChildren)
              return reply.code(404).send({ error: 'unknown op', code: 'not_found' });
            return await host.wsRestackChildren(b.ref, b.req);
          case 'restack-manual':
            if (!host.wsRestackManual)
              return reply.code(404).send({ error: 'unknown op', code: 'not_found' });
            return await host.wsRestackManual(b.ref, b.op as RestackManualOp);
          case 'save-attachment':
            return await host.wsSaveAttachment(b.ref, b.group, b.name, b.dataBase64);
          case 'read-attachment':
            if (!host.wsReadAttachment)
              return reply.code(404).send({ error: 'unknown op', code: 'not_found' });
            return await host.wsReadAttachment(b.ref, b.path);
          case 'cleanup-facts':
            return await host.wsCleanupFacts(b.ref, b.base);
          case 'cleanup-apply':
            return await host.wsCleanupApply(b.ref, b.base, b.items);
        }
      } catch (e) {
        return sendHostError(reply, e);
      }
    },
  );

  // Sessions: persistent PTYs; attach = NDJSON replay from `since`, then live, with a heartbeat.
  // Storage cleanup: cockpit leftovers in the agent's temp dir (fixed name patterns only).
  app.post('/v1/cockpit/tmp-cleanup/facts', async () => host.tmpCleanupFacts());
  // An AI web test's newest screenshot (evidence for a mark or a finding). The run id names its temp folder.
  app.post('/v1/cockpit/bench-web-shot', async (req, reply) => {
    const p = z
      .object({ runId: z.string().uuid(), since: z.number().nonnegative() })
      .safeParse(req.body);
    if (!p.success) return reply.code(422).send({ error: 'invalid request', code: 'validation' });
    const png = await host.benchWebShot(p.data.runId, p.data.since);
    return { png: png ? png.toString('base64') : null };
  });
  app.post('/v1/cockpit/tmp-cleanup/apply', async (req, reply) => {
    const p = z.object({ names: z.array(z.string().min(1).max(120)).max(500) }).safeParse(req.body);
    if (!p.success) return reply.code(422).send({ error: 'invalid request', code: 'validation' });
    return host.tmpCleanupApply(p.data.names);
  });
  app.get('/v1/cockpit/sessions', async () => host.sessions());
  app.post('/v1/cockpit/sessions', async (req, reply) => {
    const p = SessionStart.safeParse(req.body);
    if (!p.success) return reply.code(422).send({ error: 'invalid request', code: 'validation' });
    try {
      const { ref, ...opts } = p.data;
      return await host.sessionStart(ref, opts);
    } catch (e) {
      return sendHostError(reply, e);
    }
  });
  const withId = (
    op: 'input' | 'resize' | 'kill' | 'pause',
    fn: (id: string, body: unknown) => Promise<void>,
  ) =>
    app.post<{ Params: { id: string } }>(`/v1/cockpit/sessions/:id/${op}`, async (req, reply) => {
      const id = SessionId.safeParse(req.params);
      if (!id.success) return reply.code(422).send({ error: 'invalid id', code: 'validation' });
      try {
        await fn(id.data.id, req.body);
        return { ok: true };
      } catch (e) {
        return sendHostError(reply, e);
      }
    });
  withId('input', (id, b) => host.sessionInput(id, Input.parse(b).data));
  withId('resize', (id, b) => {
    const r = Resize.parse(b);
    return host.sessionResize(id, r.cols, r.rows);
  });
  withId('kill', (id) => host.sessionKill(id));
  withId('pause', (id) => host.sessionPause(id));
  app.post<{ Params: { id: string } }>('/v1/cockpit/sessions/:id/update', async (req, reply) => {
    const id = SessionId.safeParse(req.params);
    const body = SessionUpdateBody.safeParse(req.body);
    if (!id.success || !body.success)
      return reply.code(422).send({ error: 'invalid request', code: 'validation' });
    try {
      return await host.sessionUpdate(id.data.id, body.data);
    } catch (e) {
      return sendHostError(reply, e);
    }
  });
  app.post<{ Params: { id: string } }>(
    '/v1/cockpit/sessions/:id/figma-write',
    async (req, reply) => {
      const id = SessionId.safeParse(req.params);
      const body = FigmaWriteBody.safeParse(req.body);
      if (!id.success || !body.success)
        return reply.code(422).send({ error: 'invalid request', code: 'validation' });
      try {
        return await host.sessionSetFigmaWrite(id.data.id, body.data.write);
      } catch (e) {
        return sendHostError(reply, e);
      }
    },
  );
  app.get('/v1/cockpit/agent-reach', async (req, reply) => {
    try {
      return await host.agentReachStatus(
        (req.query as { refresh?: string } | undefined)?.refresh === '1',
      );
    } catch (e) {
      return sendHostError(reply, e);
    }
  });
  app.post('/v1/cockpit/agent-reach/install', async (_req, reply) => {
    try {
      return await host.agentReachInstall();
    } catch (e) {
      return sendHostError(reply, e);
    }
  });
  // Chat storage: sizes, breakdown, Slim, Delete, leftover transcripts (Relay-made ones only).
  app.post('/v1/cockpit/chat-storage', async (req, reply) => {
    const p = ChatStorageOpSchema.safeParse(req.body);
    if (!p.success) return reply.code(422).send({ error: 'invalid request', code: 'validation' });
    try {
      return await host.chatStorage(p.data);
    } catch (e) {
      return sendHostError(reply, e);
    }
  });
  // Chat folders: checked against the agent's chat roots (HOST_AGENT_CHAT_ROOTS, default the home folder).
  app.post('/v1/cockpit/chat-fs', { bodyLimit: 8 * 1024 * 1024 }, async (req, reply) => {
    const p = ChatFsOpSchema.safeParse(req.body);
    if (!p.success) return reply.code(422).send({ error: 'invalid request', code: 'validation' });
    try {
      return await host.chatFs(p.data);
    } catch (e) {
      return sendHostError(reply, e);
    }
  });
  app.post<{ Params: { id: string } }>('/v1/cockpit/sessions/:id/switch', async (req, reply) => {
    const id = SessionId.safeParse(req.params);
    const body = z
      .object({
        to: SessionLadderStepSchema,
        plan: SessionAccountPlanSchema,
        when: z.enum(['now', 'after_turn']),
      })
      .safeParse(req.body);
    if (!id.success || !body.success)
      return reply.code(422).send({ error: 'invalid request', code: 'validation' });
    try {
      return await host.sessionSwitch(id.data.id, body.data);
    } catch (e) {
      return sendHostError(reply, e);
    }
  });

  // Prompt versions: an edit or a switch, and the files check before one (`promptBranches.ts`).
  app.post<{ Params: { id: string } }>('/v1/cockpit/sessions/:id/branch', async (req, reply) => {
    const id = SessionId.safeParse(req.params);
    const body = SessionBranchRequestSchema.safeParse(req.body);
    if (!id.success || !body.success)
      return reply.code(422).send({ error: 'invalid request', code: 'validation' });
    try {
      return await host.sessionBranch(id.data.id, body.data);
    } catch (e) {
      return sendHostError(reply, e);
    }
  });
  app.post<{ Params: { id: string } }>(
    '/v1/cockpit/sessions/:id/branch-check',
    async (req, reply) => {
      const id = SessionId.safeParse(req.params);
      const body = SessionBranchCheckSchema.safeParse(req.body);
      if (!id.success || !body.success)
        return reply.code(422).send({ error: 'invalid request', code: 'validation' });
      try {
        return await host.sessionBranchCheck(id.data.id, body.data);
      } catch (e) {
        return sendHostError(reply, e);
      }
    },
  );

  app.get<{ Params: { id: string }; Querystring: { since?: string } }>(
    '/v1/cockpit/sessions/:id/attach',
    async (req, reply) => {
      const id = SessionId.safeParse(req.params);
      if (!id.success) return reply.code(422).send({ error: 'invalid id', code: 'validation' });
      const since = Math.max(0, Number.parseInt(req.query.since ?? '0', 10) || 0);
      const abort = new AbortController();
      const known = (await host.sessions()).some((x) => x.id === id.data.id);
      if (!known)
        return reply.code(404).send({ error: 'Unknown session.', code: 'session_not_found' });
      reply.hijack();
      const res = reply.raw;
      res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });
      const write = (e: unknown) => {
        if (!res.writableEnded) res.write(`${JSON.stringify(e)}\n`);
      };
      const hb = setInterval(() => write({ t: 'hb' }), 15_000);
      res.on('close', () => abort.abort());
      try {
        await host.sessionAttach(id.data.id, since, write, abort.signal);
      } catch {
        /* the client sees the stream end */
      }
      clearInterval(hb);
      if (!res.writableEnded) res.end();
    },
  );

  app.post('/v1/cockpit/hermes', async (req, reply) => {
    const p = HermesOpSchema.safeParse(req.body);
    if (!p.success) return reply.code(422).send({ error: 'invalid request', code: 'validation' });
    try {
      return await host.hermes(p.data);
    } catch (e) {
      return sendHostError(reply, e);
    }
  });

  app.post('/v1/cockpit/accounts', async (req, reply) => {
    const p = AccountOpSchema.safeParse(req.body);
    if (!p.success) return reply.code(422).send({ error: 'invalid request', code: 'validation' });
    try {
      return await host.accounts(p.data);
    } catch (e) {
      return sendHostError(reply, e);
    }
  });

  app.post('/v1/cockpit/ai', { bodyLimit: 40 * 1024 * 1024 }, async (req, reply) => {
    const p = AiSchema.safeParse(req.body);
    if (!p.success) return reply.code(422).send({ error: 'invalid request', code: 'validation' });
    try {
      return await host.ai(p.data);
    } catch (e) {
      return sendHostError(reply, e);
    }
  });
}
