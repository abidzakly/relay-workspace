import {
  apiProviderOf,
  ENGINE_USAGE_LINKS,
  type AiEngine,
  type AiEngineInfo,
  type AiUsageResponse,
  type EngineUsage,
  type HostAgentUsage,
  type ProbeUsage,
} from '@relay/shared';

/**
 * `GET /api/ai/usage`: every engine in the user's order with its plan-limit usage. Claude and Codex come from the
 * host's probe (`agentUsage.ts`); the others have no readable source and say so. Each engine also carries Relay's own
 * cooldown (set when it just failed, often a spent limit), the one signal every engine has.
 *
 * `probe`: undefined = no host or a host agent older than this feature; null = the probe failed.
 */
export function buildUsage(
  engines: readonly AiEngineInfo[],
  probe: HostAgentUsage | null | undefined,
  cooling: ReadonlyMap<AiEngine, number>,
  now: number,
): AiUsageResponse {
  const fromProbe = (p: ProbeUsage | undefined): ProbeUsage =>
    p ??
    (probe === undefined
      ? { state: 'unavailable', reason: 'old_agent', windows: [] }
      : { state: 'error', reason: 'failed', windows: [] });

  const rows: EngineUsage[] = engines.map(({ engine, available, on }) => {
    const until = cooling.get(engine) ?? 0;
    const link = ENGINE_USAGE_LINKS[engine];
    const base = {
      engine,
      active: available && on,
      ...(until > now ? { coolingUntil: new Date(until).toISOString() } : {}),
      ...(link ? { link } : {}),
    };
    if (engine === 'claude_cli')
      return { ...base, ...fromProbe(probe?.claude), source: 'claude_oauth' };
    if (engine === 'codex_cli')
      return { ...base, ...fromProbe(probe?.codex), source: 'codex_sessions' };
    return {
      ...base,
      state: 'unavailable',
      reason: apiProviderOf(engine) ? 'api_key' : 'no_source',
      windows: [],
      source: 'none',
    };
  });

  // Engines in use first, in the user's order; the rest keep their order after them.
  const sorted = [...rows.filter((r) => r.active), ...rows.filter((r) => !r.active)];
  return { engines: sorted, fetchedAt: new Date(now).toISOString() };
}
