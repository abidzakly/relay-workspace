import { existsSync, readFileSync } from 'node:fs';
import type { RelayBuildStatus, RelayRebuildProgress } from '@relay/shared';
import { ActionError } from '../actionError';
import {
  AgentRefusedError,
  AgentUnreachableError,
  type HostAgentClient,
} from '../../hostAgent/client';
import type { Logger } from '../../util/logger';
import type { CockpitSessionService } from '../cockpit/sessionService';
import type { WorkspaceService } from '../cockpit/workspaces';
import { isInstall, needsAgent, needsDashboard } from './classify';
import { tagOf } from './remote';
import type { RelayAgentStatus } from './protocol';
import type { SourceSnapshot } from './snapshot';

const CACHE_MS = 20_000;
const FIX_LOG_MAX = 12_000;

interface BuildInfo extends SourceSnapshot {
  builtAt: string | null;
  /** `git describe --tags --always` at build time: the version label the web app shows. Null in older builds. */
  version: string | null;
}

/** `dist/build-info.json`, written by `scripts/build.mjs` next to the bundle. Null in dev or when missing. */
function readBuildInfo(): BuildInfo | null {
  try {
    const url = new URL('./build-info.json', import.meta.url);
    if (!existsSync(url)) return null;
    const j = JSON.parse(readFileSync(url, 'utf8')) as Partial<BuildInfo>;
    return {
      commit: typeof j.commit === 'string' ? j.commit : null,
      branch: typeof j.branch === 'string' ? j.branch : null,
      dirty: j.dirty && typeof j.dirty === 'object' ? j.dirty : {},
      builtAt: typeof j.builtAt === 'string' ? j.builtAt : null,
      version: typeof j.version === 'string' ? j.version : null,
    };
  } catch {
    return null;
  }
}

/**
 * A container id visible from inside: Docker mounts `/etc/hostname` etc. from `/var/lib/docker/containers/<id>/`.
 * With `network_mode: service:vpn` that is the vpn container's id, not ours; the agent only needs it to find the
 * compose project, and targets the dashboard's service by name (`RELAY_COMPOSE_SERVICE`, default `app`).
 */
function readContainerId(): string | null {
  try {
    const m = /\/containers\/([0-9a-f]{64})\//.exec(readFileSync('/proc/self/mountinfo', 'utf8'));
    if (m) return m[1]!;
  } catch {
    // not Linux, or no procfs
  }
  const h = process.env.HOSTNAME ?? '';
  return /^[0-9a-f]{12,64}$/.test(h) ? h : null;
}

const NONE = { dashboard: false, agent: false, install: false, pull: false };

function agentError(e: unknown): ActionError {
  if (e instanceof AgentRefusedError) {
    let body: { error?: string; code?: string; id?: string } = {};
    try {
      body = JSON.parse(e.detail) as typeof body;
    } catch {
      // plain text
    }
    return new ActionError(
      e.status === 404 ? 404 : 409,
      body.code ?? 'agent_refused',
      body.error ?? e.message,
      body.id ? { id: body.id } : undefined,
    );
  }
  if (e instanceof AgentUnreachableError) {
    return new ActionError(
      503,
      'agent_unreachable',
      'The host agent cannot be reached: is pnpm agent running?',
    );
  }
  return new ActionError(500, 'rebuild_failed', (e as Error).message);
}

/**
 * "Rebuild Relay" on the dashboard side: asks the host agent how the checkout differs from this image and from the
 * agent's own start, turns that into what needs a restart, and drives the rebuild and the agent restart through it.
 */
export class RelayBuildService {
  private readonly built = readBuildInfo();
  private readonly containerId = readContainerId();
  private readonly service = process.env.RELAY_COMPOSE_SERVICE?.trim() || 'app';
  private cached: { at: number; value: RelayBuildStatus } | null = null;
  private inflight: Promise<RelayBuildStatus> | null = null;

  constructor(
    private readonly d: {
      agent: HostAgentClient | null;
      production: boolean;
      log: Logger;
      workspaces?: WorkspaceService | undefined;
      sessions?: CockpitSessionService | undefined;
    },
  ) {}

  private mode(): RelayBuildStatus['mode'] {
    if (!this.d.production) return 'dev';
    return this.d.agent && this.containerId ? 'docker' : 'native';
  }

  private empty(unavailable: string | null): RelayBuildStatus {
    return {
      mode: this.mode(),
      unavailable,
      built: this.built
        ? { commit: this.built.commit, branch: this.built.branch, at: this.built.builtAt }
        : null,
      source: null,
      needs: NONE,
      commits: [],
      ahead: 0,
      changedFiles: { dashboard: 0, agent: 0 },
      agentRestartable: false,
      running: [],
      job: null,
      fixWorkspaceId: null,
      remote: null,
      release: null,
    };
  }

  async status(fresh = false): Promise<RelayBuildStatus> {
    if (!fresh && this.cached && Date.now() - this.cached.at < CACHE_MS) return this.cached.value;
    this.inflight ??= (fresh ? this.fetchRemote() : Promise.resolve())
      .then(() => this.compute())
      .finally(() => {
        this.inflight = null;
      });
    const value = await this.inflight;
    this.cached = { at: Date.now(), value };
    return value;
  }

  /** Asks the agent to fetch the upstream now (it does on its own every few minutes). Best effort. */
  private async fetchRemote(): Promise<void> {
    if (this.mode() !== 'docker' || !this.containerId) return;
    await this.d
      .agent!.json(
        'POST',
        '/v1/relay/fetch',
        { containerId: this.containerId, service: this.service },
        100_000,
      )
      .catch(() => undefined);
  }

  private async compute(): Promise<RelayBuildStatus> {
    const mode = this.mode();
    if (mode !== 'docker') return this.empty(mode === 'dev' ? 'dev' : 'not_docker');
    if (!this.built?.commit) return this.empty('no_build_info');
    let st: RelayAgentStatus;
    try {
      st = await this.d.agent!.json<RelayAgentStatus>(
        'POST',
        '/v1/relay/status',
        {
          containerId: this.containerId,
          service: this.service,
          built: { commit: this.built.commit, branch: this.built.branch, dirty: this.built.dirty },
        },
        45_000,
      );
    } catch (e) {
      // An agent from before this feature has no /v1/relay routes (404): it needs one manual restart.
      const why =
        e instanceof AgentRefusedError && e.status === 404 ? 'agent_outdated' : 'agent_unreachable';
      return this.empty(why);
    }
    if (!st.stack || !st.dashboard) return this.empty(st.stackError ?? 'no_stack');

    const remote = st.remote ?? null;
    const pull = !!remote && remote.behind > 0 && remote.blocked === null;
    // What the pull brings counts as if it were already in the checkout.
    const incoming = pull ? remote.changed : [];
    const dashChanged = st.dashboard.changed;
    const dashFiles =
      dashChanged === null
        ? null
        : [...new Set([...dashChanged, ...incoming])].filter(needsDashboard);
    const agentFiles = [...new Set([...(st.agent?.changed ?? []), ...incoming])].filter(needsAgent);
    // The release tag the checkout will be on (after the pull, if one is due), against the build's label: a tag
    // pushed after its merge commit was built leaves the label one release behind until the image is rebuilt.
    const target = pull ? (remote.tag ?? null) : (st.dashboard.source.tag ?? null);
    const release =
      this.built.version && target && tagOf(this.built.version) !== target ? target : null;
    const root = st.stack.root.replace(/\/+$/, '');
    const ws = this.d.workspaces?.list().find((w) => w.absPath.replace(/\/+$/, '') === root);

    return {
      mode,
      unavailable: null,
      built: { commit: this.built.commit, branch: this.built.branch, at: this.built.builtAt },
      source: {
        commit: st.dashboard.source.commit,
        branch: st.dashboard.source.branch,
        dirtyFiles: st.dashboard.source.dirty,
      },
      needs: {
        // An image from a commit this checkout lacks cannot be compared: rebuilding is the safe answer.
        dashboard: dashFiles === null || dashFiles.length > 0 || release !== null,
        agent: agentFiles.length > 0,
        install: agentFiles.some(isInstall),
        pull,
      },
      commits: st.dashboard.commits,
      ahead: st.dashboard.ahead,
      changedFiles: { dashboard: dashFiles?.length ?? 0, agent: agentFiles.length },
      agentRestartable: st.agent?.supervised ?? false,
      running: st.running,
      job: st.job,
      fixWorkspaceId: ws?.id ?? null,
      remote: remote && {
        upstream: remote.upstream,
        behind: remote.behind,
        commits: remote.commits,
        blocked: remote.blocked,
        fetchedAt: remote.fetchedAt,
        fetchError: remote.fetchError,
      },
      release,
    };
  }

  /**
   * "Update Relay": pulls the upstream when the checkout can fast-forward, then rebuilds the image when anything it
   * holds changed. Decided here, from a fresh look, so one click does what is due.
   */
  async rebuild(): Promise<{ id: string; pulled: boolean; built: boolean }> {
    if (this.mode() !== 'docker' || !this.containerId) {
      throw new ActionError(409, 'not_docker', 'Relay does not run in the Docker stack here.');
    }
    const st = await this.status(true);
    const pull = st.needs.pull;
    // An agent from before "Update Relay" knows neither flag: send them only when there is a pull.
    const body = pull
      ? { containerId: this.containerId, service: this.service, pull, build: st.needs.dashboard }
      : { containerId: this.containerId, service: this.service };
    if (!pull && !st.needs.dashboard) {
      throw new ActionError(409, 'up_to_date', 'The dashboard is already up to date.');
    }
    try {
      const r = await this.d.agent!.json<{ id: string }>('POST', '/v1/relay/rebuild', body, 30_000);
      this.cached = null;
      return { id: r.id, pulled: pull, built: pull ? st.needs.dashboard : true };
    } catch (e) {
      throw agentError(e);
    }
  }

  async progress(id: string, from: number): Promise<RelayRebuildProgress> {
    if (!this.d.agent) throw new ActionError(409, 'not_docker', 'No host agent.');
    try {
      return await this.d.agent.json<RelayRebuildProgress>(
        'GET',
        `/v1/relay/rebuild/${encodeURIComponent(id)}?from=${from}`,
        undefined,
        15_000,
      );
    } catch (e) {
      throw agentError(e);
    }
  }

  async restartAgent(input: { force: boolean; install: boolean }): Promise<{ ok: true }> {
    if (!this.d.agent) throw new ActionError(409, 'not_docker', 'No host agent.');
    try {
      await this.d.agent.json('POST', '/v1/relay/restart-agent', input, 15_000);
      this.cached = null;
      return { ok: true };
    } catch (e) {
      throw agentError(e);
    }
  }

  /** "Fix with AI": a session in the stack's checkout, told why the image build failed. Never pushes. */
  async fixWithAi(id: string): Promise<{ workspaceId: string; sessionId: string }> {
    const st = await this.status(true);
    const workspaceId = st.fixWorkspaceId;
    if (!workspaceId || !this.d.sessions) {
      throw new ActionError(
        409,
        'no_workspace',
        'No Cockpit workspace points at the Relay checkout. Add it in Settings → Workspaces.',
      );
    }
    const log = await this.fullLog(id);
    const tail = log.length > FIX_LOG_MAX ? `[…cut]\n${log.slice(-FIX_LOG_MAX)}` : log;
    const prompt = `Rebuilding Relay's Docker image failed (\`docker compose … up -d --build --no-deps app\`, run in this checkout${st.source?.branch ? ` on ${st.source.branch}` : ''}).
The log's end:
<build-log>
${tail}
</build-log>

Find why the image build fails and fix it in this checkout, so the build passes again. Read the error first; it is usually a type error or a failed \`pnpm build\` step.
- Start in plan mode: show the cause and the fix, then change files only after I approve.
- Run \`pnpm typecheck\` and \`pnpm build\` to check your fix; I will rebuild Relay myself, with the Rebuild Relay button that shows above the chat box.
- Do not commit unless I ask. Never push.`;
    const s = await this.d.sessions.startPreferred(workspaceId);
    await this.d.sessions.prompt(s.id, prompt);
    return { workspaceId, sessionId: s.id };
  }

  private async fullLog(id: string): Promise<string> {
    let from = 0;
    let out = '';
    for (let k = 0; k < 64; k++) {
      const p = await this.progress(id, from);
      out += p.log;
      if (p.next === from || p.log.length === 0) break;
      from = p.next;
    }
    return out;
  }
}
