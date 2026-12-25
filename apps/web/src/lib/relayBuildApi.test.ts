import { describe, expect, it } from 'vitest';
import type { RelayBuildStatus } from '@relay/shared';
import { relayBuildDue, relayRebuildOffer, relayUpdateStartable } from './relayBuildApi';

const status = (over: Partial<RelayBuildStatus> = {}): RelayBuildStatus => ({
  mode: 'docker',
  unavailable: null,
  built: { commit: 'a', branch: 'main', at: '2026-12-15T00:00:00Z' },
  source: { commit: 'b', branch: 'main', dirtyFiles: 0 },
  needs: { dashboard: true, agent: false, install: false, pull: false },
  commits: [],
  ahead: 1,
  changedFiles: { dashboard: 1, agent: 0 },
  agentRestartable: true,
  running: [],
  job: null,
  fixWorkspaceId: 'ws-relay',
  remote: null,
  release: null,
  ...over,
});

describe('relayRebuildOffer', () => {
  it('offers the rebuild in a chat on the Relay checkout once its turn ends', () => {
    expect(relayRebuildOffer(status(), 'ws-relay', false)).toBe(true);
  });

  it('waits while the agent works', () => {
    expect(relayRebuildOffer(status(), 'ws-relay', true)).toBe(false);
  });

  it('stays out of chats on other workspaces', () => {
    expect(relayRebuildOffer(status(), 'ws-other', false)).toBe(false);
    expect(relayRebuildOffer(status({ fixWorkspaceId: null }), 'ws-relay', false)).toBe(false);
  });

  it('stays hidden when the Relay is current or the check could not run', () => {
    const current = { dashboard: false, agent: false, install: false, pull: false };
    expect(relayRebuildOffer(status({ needs: current }), 'ws-relay', false)).toBe(false);
    expect(relayRebuildOffer(status({ unavailable: 'agent_unreachable' }), 'ws-relay', false)).toBe(
      false,
    );
    expect(relayRebuildOffer(undefined, 'ws-relay', false)).toBe(false);
  });

  it('shows while a rebuild runs, so its progress is one press away', () => {
    const current = { dashboard: false, agent: false, install: false, pull: false };
    expect(relayRebuildOffer(status({ needs: current, job: 'job-1' }), 'ws-relay', false)).toBe(
      true,
    );
  });
});

describe('Update Relay from upstream', () => {
  const current = { dashboard: false, agent: false, install: false, pull: false };
  const remote = (over: Partial<NonNullable<RelayBuildStatus['remote']>> = {}) => ({
    upstream: 'origin/main',
    behind: 3,
    commits: [],
    blocked: null,
    fetchedAt: null,
    fetchError: null,
    ...over,
  });

  it('shows and starts in one click when the checkout can fast-forward', () => {
    const s = status({ needs: { ...current, pull: true }, ahead: 0, remote: remote() });
    expect(relayBuildDue(s)).toBe(true);
    expect(relayUpdateStartable(s)).toBe(true);
  });

  it('shows a blocked update without starting it', () => {
    const s = status({ needs: current, ahead: 0, remote: remote({ blocked: 'diverged' }) });
    expect(relayBuildDue(s)).toBe(true);
    expect(relayUpdateStartable(s)).toBe(false);
  });

  it('stays hidden when the checkout matches its upstream and the build', () => {
    expect(relayBuildDue(status({ needs: current, ahead: 0, remote: remote({ behind: 0 }) }))).toBe(
      false,
    );
  });

  it('needs the supervisor for an agent-only update', () => {
    const s = status({ needs: { ...current, agent: true }, agentRestartable: false });
    expect(relayUpdateStartable(s)).toBe(false);
  });
});

describe('a new release tag alone', () => {
  it('offers the update so the version label catches up', () => {
    const s = status({
      release: 'v0.19.0',
      ahead: 0,
      changedFiles: { dashboard: 0, agent: 0 },
      built: { commit: 'b', branch: 'main', at: '2026-12-22T00:00:00Z' },
    });
    expect(relayBuildDue(s)).toBe(true);
    expect(relayUpdateStartable(s)).toBe(true);
  });
});
