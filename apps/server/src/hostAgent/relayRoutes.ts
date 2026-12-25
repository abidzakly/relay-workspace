import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  closeSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Logger } from '../util/logger';
import { which } from '../util/platform';
import type { CockpitHost } from '../services/cockpit/host';
import {
  changedPaths,
  countCommits,
  newCommits,
  takeSnapshot,
  type SourceSnapshot,
} from '../services/relayBuild/snapshot';
import type {
  RelayAgentStatus,
  RelayRebuildJob,
  RelayStack,
} from '../services/relayBuild/protocol';
import { releaseTag, RemoteWatch, upstreamOf } from '../services/relayBuild/remote';

const run = promisify(execFile);

/**
 * "Rebuild Relay": the host side. The dashboard runs in Docker and cannot see the checkout it was built from, nor run
 * `docker compose`; the agent can. Routes (behind the agent's bearer token, 127.0.0.1 only):
 *
 * - `POST /v1/relay/status`: the stack the dashboard container belongs to (from its compose labels), how the checkout
 *   differs from the image and from this agent's own start, and the agent sessions that are running.
 * - `POST /v1/relay/fetch`: fetches the checkout's upstream now (status fetches it every few minutes by itself).
 * - `POST /v1/relay/rebuild`: with `pull`, fast-forwards the checkout to its upstream first; then (unless `build` is
 *   false) `docker compose … up -d --build --no-deps <service>` for that container's service only, logged to
 *   `<dataDir>/relay-rebuild/<id>.log`. The job lives here, so it outlives the container it replaces.
 * - `GET /v1/relay/rebuild/:id`: its state and log (from a byte offset).
 * - `POST /v1/relay/restart-agent`: exit with a code `scripts/agent-supervisor.mjs` restarts on (after `pnpm install`
 *   when asked). Refused when the agent does not run under the supervisor, or, unless forced, while sessions run.
 */

export const RESTART_EXIT = 75;
export const RESTART_INSTALL_EXIT = 76;

const ContainerIdSchema = z.string().regex(/^[0-9a-f]{12,64}$/);
const SnapshotSchema = z.object({
  commit: z
    .string()
    .regex(/^[0-9a-f]{40}$/)
    .nullable(),
  branch: z.string().max(300).nullable(),
  dirty: z.record(z.string().max(4096), z.string().regex(/^[0-9a-f]{40,64}$/)),
});
const ServiceSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/);
const StatusBody = z
  .object({ containerId: ContainerIdSchema, service: ServiceSchema, built: SnapshotSchema })
  .strict();
const FetchBody = z.object({ containerId: ContainerIdSchema, service: ServiceSchema }).strict();
const RebuildBody = z
  .object({
    containerId: ContainerIdSchema,
    service: ServiceSchema,
    /** Fast-forward the checkout to its upstream first. */
    pull: z.boolean().optional(),
    /** Rebuild the image (default); false for a pull that changes nothing the image holds. */
    build: z.boolean().optional(),
  })
  .strict();
const RestartBody = z.object({ force: z.boolean(), install: z.boolean() }).strict();

const LOG_CHUNK = 64 * 1024;

export interface RelayAgentOptions {
  log: Logger;
  /** `<dataDir>/relay-rebuild`: job logs and results. */
  jobsDir: string;
  /** The checkout this agent runs from, and what it held when the agent started. */
  self: { root: string; started: SourceSnapshot } | null;
  /** Runs under `scripts/agent-supervisor.mjs` (it sets RELAY_AGENT_SUPERVISED=1), so it can restart itself. */
  supervised: boolean;
  cockpit: CockpitHost;
  /** Closes the agent and exits with this code. */
  exit: (code: number) => void;
}

function dockerBin(): string {
  return (
    which('docker') ??
    [
      '/usr/local/bin/docker',
      '/opt/homebrew/bin/docker',
      '/Applications/Docker.app/Contents/Resources/bin/docker',
    ].find((p) => existsSync(p)) ??
    'docker'
  );
}

/**
 * The compose stack a container belongs to (its `com.docker.compose.*` labels), and the dashboard's service in it.
 * The dashboard names a container it can see, which is not always its own: with `network_mode: service:vpn` (a VPN
 * sidecar) it sees the vpn container's id. Any container of the project gives the project, its directory
 * and its compose files; the service is checked to exist in that project.
 */
async function stackOf(containerId: string, service: string): Promise<RelayStack> {
  const { stdout } = await run(
    dockerBin(),
    ['inspect', '--format', '{{json .Config.Labels}}', containerId],
    {
      timeout: 15_000,
    },
  );
  const labels = JSON.parse(stdout) as Record<string, string> | null;
  const root = labels?.['com.docker.compose.project.working_dir'];
  const project = labels?.['com.docker.compose.project'];
  const files = labels?.['com.docker.compose.project.config_files'];
  if (!root || !project || !files) {
    throw new Error('this container was not started by docker compose');
  }
  const { stdout: ids } = await run(
    dockerBin(),
    [
      'ps',
      '-aq',
      '--filter',
      `label=com.docker.compose.project=${project}`,
      '--filter',
      `label=com.docker.compose.service=${service}`,
    ],
    { timeout: 15_000 },
  );
  if (!ids.trim()) throw new Error(`compose project ${project} has no ${service} service`);
  return { root, project, service, configFiles: files.split(',').filter(Boolean) };
}

export function registerRelayAgentRoutes(app: FastifyInstance, o: RelayAgentOptions): void {
  mkdirSync(o.jobsDir, { recursive: true });
  let current: { id: string; done: boolean } | null = null;
  const remote = new RemoteWatch();

  const jobPaths = (id: string) => ({
    log: join(o.jobsDir, `${id}.log`),
    result: join(o.jobsDir, `${id}.json`),
  });

  app.post('/v1/relay/status', async (req, reply): Promise<RelayAgentStatus | void> => {
    const parsed = StatusBody.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: 'invalid request' });
    const { containerId, service, built } = parsed.data;

    let stack: RelayStack | null = null;
    let stackError: string | null = null;
    try {
      stack = await stackOf(containerId, service);
    } catch (e) {
      stackError = (e as Error).message.split('\n')[0] ?? 'docker inspect failed';
    }

    let dashboard: RelayAgentStatus['dashboard'] = null;
    let remoteState: RelayAgentStatus['remote'] = null;
    if (stack) {
      // In the background: this answer uses the last fetch, the next one the new refs.
      void remote.fetch(stack.root, false);
      try {
        const source = await takeSnapshot(stack.root);
        const changed = await changedPaths(stack.root, built, source);
        const commits =
          built.commit && source.commit && built.commit !== source.commit
            ? await newCommits(stack.root, built.commit, source.commit)
            : [];
        const ahead =
          built.commit && source.commit && built.commit !== source.commit
            ? await countCommits(stack.root, built.commit, source.commit)
            : 0;
        dashboard = {
          source: {
            commit: source.commit,
            branch: source.branch,
            dirty: Object.keys(source.dirty).length,
            tag: await releaseTag(stack.root, 'HEAD'),
          },
          changed,
          commits,
          ahead,
        };
        remoteState = await remote.state(stack.root, Object.keys(source.dirty)).catch(() => null);
      } catch (e) {
        stackError = (e as Error).message.split('\n')[0] ?? 'git failed';
      }
    }

    let agent: RelayAgentStatus['agent'] = null;
    if (o.self) {
      try {
        const now = await takeSnapshot(o.self.root);
        agent = {
          root: o.self.root,
          changed: await changedPaths(o.self.root, o.self.started, now),
          supervised: o.supervised,
        };
      } catch {
        agent = { root: o.self.root, changed: null, supervised: o.supervised };
      }
    }

    const sessions = (await o.cockpit.sessions().catch(() => []))
      .filter((s) => s.state === 'running')
      .map((s) => ({ id: s.id, title: s.title, kind: s.kind, workspaceId: s.workspaceId }));

    return {
      stack,
      stackError,
      dashboard,
      agent,
      running: sessions,
      job: current && !current.done ? current.id : null,
      remote: remoteState,
    };
  });

  app.post('/v1/relay/fetch', async (req, reply) => {
    const parsed = FetchBody.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: 'invalid request' });
    let stack: RelayStack;
    try {
      stack = await stackOf(parsed.data.containerId, parsed.data.service);
    } catch (e) {
      return reply.code(409).send({ error: (e as Error).message, code: 'no_stack' });
    }
    await remote.fetch(stack.root, true);
    return { ok: true };
  });

  app.post('/v1/relay/rebuild', async (req, reply) => {
    const parsed = RebuildBody.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: 'invalid request' });
    if (current && !current.done) {
      return reply
        .code(409)
        .send({ error: 'A rebuild is already running.', code: 'busy', id: current.id });
    }
    let stack: RelayStack;
    try {
      stack = await stackOf(parsed.data.containerId, parsed.data.service);
    } catch (e) {
      return reply.code(409).send({ error: (e as Error).message, code: 'no_stack' });
    }

    const { pull = false, build = true } = parsed.data;
    let upstream: { ref: string; remote: string } | null = null;
    if (pull) {
      const up = await upstreamOf(stack.root).catch(() => null);
      if (!up) {
        return reply
          .code(409)
          .send({ error: 'The checkout tracks no upstream branch.', code: 'no_upstream' });
      }
      upstream = up;
    }

    const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
    const paths = jobPaths(id);
    const out = createWriteStream(paths.log);
    const steps: { bin: string; args: string[]; env?: NodeJS.ProcessEnv }[] = [];
    if (upstream) {
      const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
      steps.push({ bin: 'git', args: ['fetch', '--tags', upstream.remote], env: gitEnv });
      // Refuses (and changes nothing) when the checkout has local commits or edits in the way.
      steps.push({ bin: 'git', args: ['merge', '--ff-only', upstream.ref], env: gitEnv });
    }
    if (build) {
      steps.push({
        bin: dockerBin(),
        args: [
          'compose',
          '-p',
          stack.project,
          '--project-directory',
          stack.root,
          ...stack.configFiles.flatMap((f) => ['-f', f]),
          'up',
          '-d',
          '--build',
          '--no-deps',
          stack.service,
        ],
        env: { ...process.env, BUILDKIT_PROGRESS: 'plain' },
      });
    }
    const job = { id, done: false };
    current = job;
    const finish = (exitCode: number | null, error?: string) => {
      if (job.done) return;
      job.done = true;
      if (error) out.write(`\n${error}\n`);
      out.end();
      const state = exitCode === 0 ? 'ok' : 'failed';
      writeFileSync(paths.result, JSON.stringify({ state, exitCode }));
      o.log.info({ id, exitCode }, 'relay rebuild finished');
    };
    const next = (k: number) => {
      const step = steps[k];
      if (!step) return finish(0);
      const name = step.bin === 'git' ? 'git' : 'docker';
      out.write(`$ ${name} ${step.args.join(' ')}\n`);
      const child = spawn(step.bin, step.args, {
        cwd: stack.root,
        env: step.env ?? process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      child.stdout.pipe(out, { end: false });
      child.stderr.pipe(out, { end: false });
      let settled = false;
      child.on('error', (e) => {
        if (settled) return;
        settled = true;
        finish(null, e.message);
      });
      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        if (code === 0) next(k + 1);
        else finish(code);
      });
    };
    next(0);
    o.log.info(
      { id, project: stack.project, service: stack.service, upstream: upstream?.ref, build },
      'relay rebuild started',
    );
    return { id };
  });

  app.get('/v1/relay/rebuild/:id', async (req, reply): Promise<RelayRebuildJob | void> => {
    const { id } = req.params as { id: string };
    const { from } = req.query as { from?: string };
    if (!/^[0-9A-Za-z-]{8,80}$/.test(id)) return reply.code(422).send({ error: 'invalid id' });
    const paths = jobPaths(id);
    if (!existsSync(paths.log)) return reply.code(404).send({ error: 'no such rebuild' });

    const size = statSync(paths.log).size;
    const start = Math.min(Math.max(0, Number(from) || 0), size);
    const len = Math.min(size - start, LOG_CHUNK);
    let log = '';
    if (len > 0) {
      const buf = Buffer.alloc(len);
      const fd = openSync(paths.log, 'r');
      try {
        readSync(fd, buf, 0, len, start);
      } finally {
        closeSync(fd);
      }
      log = buf.toString('utf8');
    }
    let state: RelayRebuildJob['state'] = 'running';
    let exitCode: number | null = null;
    if (existsSync(paths.result)) {
      const r = JSON.parse(readFileSync(paths.result, 'utf8')) as {
        state: 'ok' | 'failed';
        exitCode: number | null;
      };
      state = r.state;
      exitCode = r.exitCode;
    } else if (current?.id !== id) {
      // Started by an agent that has since gone: it never finished.
      state = 'failed';
    }
    return { id, state, exitCode, log, next: start + len };
  });

  app.post('/v1/relay/restart-agent', async (req, reply) => {
    const parsed = RestartBody.safeParse(req.body);
    if (!parsed.success) return reply.code(422).send({ error: 'invalid request' });
    if (!o.supervised) {
      return reply.code(409).send({
        error:
          'The host agent was started without the supervisor. Stop it and run pnpm agent (or pnpm stack) once more.',
        code: 'not_supervised',
      });
    }
    if (current && !current.done) {
      return reply.code(409).send({ error: 'A rebuild is still running.', code: 'busy' });
    }
    if (!parsed.data.force) {
      const running = (await o.cockpit.sessions().catch(() => [])).filter(
        (s) => s.state === 'running',
      );
      if (running.length > 0) {
        return reply.code(409).send({
          error: `${running.length} agent session(s) are working.`,
          code: 'sessions_running',
        });
      }
    }
    o.log.info({ install: parsed.data.install }, 'host agent restart requested');
    // Answer first, then go: the supervisor starts the new agent.
    setTimeout(() => o.exit(parsed.data.install ? RESTART_INSTALL_EXIT : RESTART_EXIT), 300);
    return { ok: true };
  });
}
