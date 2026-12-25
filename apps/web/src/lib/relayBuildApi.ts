import { useMutation, useQuery } from '@tanstack/react-query';
import type { RelayBuildStatus, RelayRebuildProgress } from '@relay/shared';
import { get, post } from './api';

export const relayBuildKey = ['relay-build'] as const;

/** Is the running Relay behind its checkout? Checked every minute and when the tab gets focus. */
export function useRelayBuild() {
  return useQuery({
    queryKey: relayBuildKey,
    queryFn: ({ signal }) => get<RelayBuildStatus>('/api/relay-build', { signal }),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    staleTime: 15_000,
    retry: false,
  });
}

/**
 * True when the "Update Relay" action should show: the running Relay is behind its checkout, or the checkout is
 * behind its upstream (also when that cannot fast-forward, so the dialog can say why).
 */
export function relayBuildDue(s: RelayBuildStatus | undefined): boolean {
  if (!s || s.mode !== 'docker' || s.unavailable) return false;
  return (
    s.needs.dashboard ||
    s.needs.agent ||
    s.needs.pull ||
    (s.remote?.behind ?? 0) > 0 ||
    s.job !== null
  );
}

/** One click can do it all: something is due and nothing blocks it (an agent-only update needs the supervisor). */
export function relayUpdateStartable(s: RelayBuildStatus): boolean {
  if (s.job) return false;
  return s.needs.dashboard || s.needs.pull || (s.needs.agent && s.agentRestartable);
}

/**
 * True when a Cockpit chat should offer "Rebuild Relay" at its end: it works in the checkout the running Relay was
 * built from, the Relay is behind it, and the agent is not mid-turn.
 */
export function relayRebuildOffer(
  s: RelayBuildStatus | undefined,
  workspaceId: string,
  working: boolean,
): boolean {
  if (working || !s || !relayBuildDue(s)) return false;
  return s.fixWorkspaceId !== null && s.fixWorkspaceId === workspaceId;
}

export const fetchRelayBuild = () => get<RelayBuildStatus>('/api/relay-build?fresh=1');

export const fetchRebuildProgress = (id: string, from: number) =>
  get<RelayRebuildProgress>(`/api/relay-build/rebuild/${encodeURIComponent(id)}?from=${from}`);

export function useStartRebuild() {
  return useMutation({
    mutationFn: () =>
      post<{ id: string; pulled: boolean; built: boolean }>('/api/relay-build/rebuild'),
  });
}

export const restartHostAgent = (body: { force: boolean; install: boolean }) =>
  post<{ ok: true }>('/api/relay-build/restart-agent', body);

export function useFixRebuild() {
  return useMutation({
    mutationFn: (id: string) =>
      post<{ workspaceId: string; sessionId: string }>('/api/relay-build/fix', { id }),
  });
}
