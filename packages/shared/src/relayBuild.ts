/**
 * "Rebuild Relay": whether the running Relay is behind the checkout it was built from, and what a rebuild restarts.
 * `GET /api/relay-build`.
 */
export interface RelayBuildStatus {
  /**
   * docker: the dashboard runs in the compose stack with a host agent, so it can rebuild itself.
   * dev: `pnpm dev` (tsx and Vite reload on their own). native: `pnpm start`, no rebuild from here.
   */
  mode: 'docker' | 'dev' | 'native';
  /** Set when the check could not run (agent unreachable, no build info, …); the action stays hidden. */
  unavailable: string | null;
  built: { commit: string | null; branch: string | null; at: string | null } | null;
  source: { commit: string | null; branch: string | null; dirtyFiles: number } | null;
  needs: {
    /** The `app` image is behind the checkout. */
    dashboard: boolean;
    /** The host agent runs older source than the checkout. */
    agent: boolean;
    /** Dependencies changed: the agent restart runs `pnpm install` first. */
    install: boolean;
    /** The checkout is behind its upstream and can fast-forward: the update pulls before it rebuilds. */
    pull: boolean;
  };
  /** Commits the checkout has that the running image lacks (newest first, at most 30), and how many in all. */
  commits: { sha: string; subject: string }[];
  ahead: number;
  /** How many changed paths count for the dashboard / the agent. */
  changedFiles: { dashboard: number; agent: number };
  /** The agent can restart itself (it runs under `pnpm agent`'s supervisor). */
  agentRestartable: boolean;
  /** Agent sessions working now: a host agent restart pauses them (they are restored after). */
  running: { id: string; title: string; kind: string; workspaceId: string }[];
  /** A rebuild in progress (its job id). */
  job: string | null;
  /** A Cockpit workspace at the stack's checkout: "Fix with AI" opens a session there. */
  fixWorkspaceId: string | null;
  /**
   * The checkout against its upstream (e.g. `origin/main`), fetched every few minutes. Null when it tracks none, or
   * the host agent predates this.
   */
  remote: {
    upstream: string;
    /** Commits on the upstream the checkout lacks (newest first, at most 30), and how many in all. */
    behind: number;
    commits: { sha: string; subject: string }[];
    /** diverged: the checkout has its own commits. dirty: local edits to files the update changes. */
    blocked: 'diverged' | 'dirty' | null;
    fetchedAt: string | null;
    fetchError: string | null;
  } | null;
  /**
   * A newer release tag (`v0.19.0`) than the one the running build's version label names. Set only when the build
   * recorded its label; a rebuild then shows the new version even if no file changed.
   */
  release: string | null;
}

export interface RelayRebuildProgress {
  id: string;
  state: 'running' | 'ok' | 'failed';
  exitCode: number | null;
  log: string;
  next: number;
}
