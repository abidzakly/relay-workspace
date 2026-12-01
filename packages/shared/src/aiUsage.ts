import type { AiEngine } from './ai';

/**
 * How much of each AI engine's plan limit is left, in that engine's own limit system (Claude: a 5-hour window plus
 * weekly ones; Codex: whatever windows its login reports). Engines with no readable source say so: no number is ever
 * guessed. Read on the computer where the agent logins live (the host agent when Relay runs in Docker).
 */

/**
 * Known window ids. `5h`, `weekly`, `weekly_opus`, `weekly_sonnet` come from Claude; Codex windows map onto `5h`,
 * `weekly` or `monthly` by their length, and any other length is `m<minutes>`.
 */
export type UsageWindowId =
  '5h' | 'weekly' | 'weekly_opus' | 'weekly_sonnet' | 'monthly' | `m${number}`;

export interface UsageWindow {
  id: UsageWindowId;
  /** 0–100, how much of the window is spent. */
  usedPct: number;
  /** ISO time the window resets; null when the source does not say. */
  resetsAt: string | null;
}

export type UsageSource = 'claude_oauth' | 'codex_sessions' | 'none';

/** What the probe on the agent's computer read, per CLI. Absent from an older host agent. */
export interface HostAgentUsage {
  claude: ProbeUsage;
  codex: ProbeUsage;
}

/**
 * Why an engine shows no numbers; the web app words each one. `signed_out`: no login found. `expired`: the saved
 * Claude login has lapsed (Claude Code renews it on its next run). `no_sessions`: Codex has not run yet. `reset`:
 * every window Codex last reported has reset since. `failed`: the source did not answer. `no_source`: the engine
 * offers no readable usage (Cursor, Antigravity, Hermes). `api_key`: billed per use, no plan limit. `old_agent`:
 * the host agent predates this feature.
 */
export const USAGE_REASONS = [
  'signed_out',
  'expired',
  'no_sessions',
  'reset',
  'failed',
  'no_source',
  'api_key',
  'old_agent',
] as const;
export type UsageReason = (typeof USAGE_REASONS)[number];

export interface ProbeUsage {
  state: 'ok' | 'unavailable' | 'error';
  /** Set when not `ok`. */
  reason?: UsageReason;
  windows: UsageWindow[];
  /** Plan name as the source reports it, e.g. "max" or "plus". */
  plan?: string;
  /** ISO time the numbers describe (Codex: when its last session wrote them). */
  asOf?: string;
}

export interface EngineUsage extends ProbeUsage {
  engine: AiEngine;
  source: UsageSource;
  /** Switched on in Settings > AI and able to answer. */
  active: boolean;
  /** ISO time until which Relay skips this engine after it failed (often a spent limit). */
  coolingUntil?: string;
  /** The vendor's own usage page, for engines Relay cannot read. */
  link?: string;
}

export interface AiUsageResponse {
  engines: EngineUsage[];
  fetchedAt: string;
}

/** The engines' own usage pages, shown when Relay has no data for them. */
export const ENGINE_USAGE_LINKS: Partial<Record<AiEngine, string>> = {
  claude_cli: 'https://claude.ai/settings/usage',
  cursor_cli: 'https://cursor.com/dashboard?tab=usage',
  codex_cli: 'https://chatgpt.com/codex/settings/usage',
  anthropic_api: 'https://console.anthropic.com/settings/usage',
  deepseek_api: 'https://platform.deepseek.com/usage',
};

/** A window length in minutes to its id: 300 → `5h`, 10080 → `weekly`, about a month → `monthly`. */
export function usageWindowIdFor(minutes: number): UsageWindowId {
  if (minutes === 300) return '5h';
  if (minutes === 10_080) return 'weekly';
  if (minutes >= 40_000 && minutes <= 46_000) return 'monthly';
  return `m${Math.round(minutes)}`;
}

/** The tightest window decides how close an engine is to its limit. */
export function usagePeak(windows: readonly UsageWindow[]): number | null {
  return windows.length === 0 ? null : Math.max(...windows.map((w) => w.usedPct));
}
