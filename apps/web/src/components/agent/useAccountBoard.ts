import {
  AGENT_KINDS,
  engineOf,
  type AccountUsage,
  type AgentAccountPolicy,
  type AgentAccountView,
  type AgentKind,
} from '@relay/shared';
import { useAccountUsage, useAgentAccounts } from '@/lib/accountsApi';
import { useAiEngines } from '@/lib/cockpitApi';

/** One pass with everything a surface shows about it. */
export interface AccountRow extends AgentAccountView {
  usage: AccountUsage | undefined;
  /** Epoch ms the pass is usable again; null = it answers now. */
  restUntil: number | null;
  /** Epoch ms the rest began, for the draining ring. */
  restFrom: number | null;
}

export interface AccountBoard {
  rows: AccountRow[];
  byKind: Record<AgentKind, AccountRow[]>;
  policies: Record<AgentKind, AgentAccountPolicy> | undefined;
  /** Agents whose CLI is installed and logged in on the host. */
  installed: Set<AgentKind>;
  isLoading: boolean;
  error: unknown;
}

/** Accounts, their usage and rests, and which agents are installed: one view every account surface reads. */
export function useAccountBoard(withUsage = true): AccountBoard {
  const list = useAgentAccounts();
  const usage = useAccountUsage(withUsage);
  const engines = useAiEngines().data;
  const usageById = new Map((usage.data?.accounts ?? []).map((u) => [u.id, u]));
  const now = Date.now();
  const rows: AccountRow[] = (list.data?.accounts ?? []).map((a) => {
    const u = usageById.get(a.id);
    const until =
      a.runtime.state === 'limited' && a.runtime.limitedUntil && a.runtime.limitedUntil > now
        ? a.runtime.limitedUntil
        : u?.limitedUntil && u.limitedUntil > now
          ? u.limitedUntil
          : null;
    return {
      ...a,
      usage: u,
      restUntil: until,
      restFrom: until ? (a.runtime.limitedAt ?? until - 5 * 3600_000) : null,
    };
  });
  const byKind = Object.fromEntries(
    AGENT_KINDS.map((k) => [k, rows.filter((r) => r.kind === k)]),
  ) as Record<AgentKind, AccountRow[]>;
  const installed = new Set<AgentKind>(
    engines
      ? AGENT_KINDS.filter((k) => engines.some((e) => e.engine === engineOf(k) && e.available))
      : AGENT_KINDS,
  );
  return {
    rows,
    byKind,
    policies: list.data?.policies,
    installed,
    isLoading: list.isLoading,
    error: list.error,
  };
}

/** How full the tightest window is (0–100), or null when the pass reports no usage. */
export function peakUsed(r: AccountRow): number | null {
  const w = r.usage?.probe.windows ?? [];
  return w.length > 0 ? Math.max(...w.map((x) => x.usedPct)) : null;
}
