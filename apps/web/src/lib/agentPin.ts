import type { AgentKind } from '@relay/shared';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * The agent (and account) picked next to each AI text box, kept per box ("surface") in this browser. A request from a
 * surface carries it as `x-relay-agent` / `x-relay-account` headers (see `api.ts`), and the server answers with that
 * agent; `null` = Relay's own chain (Settings > AI), the default. Switching mid-conversation is just picking again:
 * the history lives in the page, so the next answer comes from the new agent with the whole conversation.
 */

export interface AgentPick {
  kind: AgentKind;
  /** Unset = whichever account of the agent holds the baton. */
  accountId?: string | undefined;
}

export const AGENT_SURFACES = [
  'mrCreate',
  'reviewAssist',
  'deck',
  'restack',
  'testBench',
  'threadAgent',
  'cardStart',
  'mrRevise',
] as const;
export type AgentSurface = (typeof AGENT_SURFACES)[number];

/** Which surface a request path belongs to. */
const ROUTES: [RegExp, AgentSurface][] = [
  [/^\/api\/mr-create\/(chat|summary)$/, 'mrCreate'],
  [/^\/api\/review-assist\/(explain|propose)$/, 'reviewAssist'],
  [/^\/api\/deck\/[^/]+\/(explain|grade|request-change)$/, 'deck'],
  [/^\/api\/mrs\/.+\/restack\/ai$/, 'restack'],
  [/^\/api\/test-bench\/(fix|ai-run)/, 'testBench'],
  [/^\/api\/cockpit\/(thread-explain|thread-agent|threads-agent)$/, 'threadAgent'],
  [/^\/api\/cockpit\/card-start/, 'cardStart'],
  [/^\/api\/cockpit\/(mr-revise|branch-revise)$/, 'mrRevise'],
];

export const useAgentPins = create<{
  picks: Partial<Record<AgentSurface, AgentPick | null>>;
  set: (surface: AgentSurface, pick: AgentPick | null) => void;
}>()(
  persist(
    (set) => ({
      picks: {},
      set: (surface, pick) => set((s) => ({ picks: { ...s.picks, [surface]: pick } })),
    }),
    { name: 'relay.agentPins', version: 1 },
  ),
);

export function useAgentPin(
  surface: AgentSurface,
): [AgentPick | null, (p: AgentPick | null) => void] {
  const pick = useAgentPins((s) => s.picks[surface] ?? null);
  const set = useAgentPins((s) => s.set);
  return [pick, (p) => set(surface, p)];
}

/** The headers a request to `path` carries for its surface's pick; empty when the surface follows the chain. */
export function pinHeaders(path: string): Record<string, string> {
  const bare = path.split('?')[0] ?? path;
  const surface = ROUTES.find(([re]) => re.test(bare))?.[1];
  if (!surface) return {};
  const pick = useAgentPins.getState().picks[surface];
  if (!pick) return {};
  return {
    'x-relay-agent': pick.kind,
    ...(pick.accountId ? { 'x-relay-account': pick.accountId } : {}),
  };
}
