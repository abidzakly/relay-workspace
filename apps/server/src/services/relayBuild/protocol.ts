/** Wire types between the dashboard and the host agent for "Rebuild Relay". */

import type { RemoteState } from './remote';

export interface RelayStack {
  /** The checkout the stack was started in (compose working dir). */
  root: string;
  project: string;
  service: string;
  configFiles: string[];
}

export interface RelayAgentStatus {
  stack: RelayStack | null;
  /** Why the stack could not be read (no docker, not a compose container, …). */
  stackError: string | null;
  /** The checkout against the image. Null without a stack. */
  dashboard: {
    /** `tag`: the newest release tag HEAD reaches (absent from agents before it). */
    source: { commit: string | null; branch: string | null; dirty: number; tag?: string | null };
    /** Paths that differ from what the image was built from; null = cannot tell (unknown build commit). */
    changed: string[] | null;
    /** Commits the checkout has that the image lacks (newest first, at most 30). */
    commits: { sha: string; subject: string }[];
    ahead: number;
  } | null;
  /** The checkout against what the agent started from. */
  agent: { root: string; changed: string[] | null; supervised: boolean } | null;
  /** Agent sessions that are working right now (a restart of the agent pauses them). */
  running: { id: string; title: string; kind: string; workspaceId: string }[];
  /** A rebuild in progress. */
  job: string | null;
  /** The checkout against its upstream (fetched every few minutes). Absent from agents before "Update Relay". */
  remote?: RemoteState | null;
}

export interface RelayRebuildJob {
  id: string;
  state: 'running' | 'ok' | 'failed';
  exitCode: number | null;
  /** Log text from the requested offset. */
  log: string;
  /** Offset to ask from next. */
  next: number;
}
