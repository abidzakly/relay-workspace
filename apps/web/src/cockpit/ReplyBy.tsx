import { createContext, useContext } from 'react';
import { engineOf, type AiGeneratedBy, type SessionAgentRef } from '@relay/shared';
import { GeneratedBy } from '@/components/GeneratedBy';
import type { DocReplyBy } from '@/lib/conversation';

/** The session's own agent and account: who answered a reply the transcript names no agent for (no handoff yet). */
export const SessionReplyAgent = createContext<SessionAgentRef | null>(null);

/** A reply's author as the line under it shows it; null when the agent is unknown. Exported for tests. */
export function replyGeneratedBy(
  by: DocReplyBy,
  own: SessionAgentRef | null,
): AiGeneratedBy | null {
  const agent = by.agent ?? own;
  if (!agent) return null;
  return {
    engine: engineOf(agent.kind),
    model: by.model ?? 'default',
    ...(by.effort ? { effort: by.effort } : {}),
    // The CLI's own login (no account id) is not named: only a pass among several is.
    ...(agent.id ? { account: { id: agent.id, label: agent.label } } : {}),
    ...(by.at != null ? { at: by.at } : {}),
  };
}

/** The line under a turn's last reply: agent · model · effort · account · time. */
export function ReplyBy({ by }: { by: DocReplyBy }) {
  const own = useContext(SessionReplyAgent);
  const shown = replyGeneratedBy(by, own);
  return shown ? <GeneratedBy by={shown} /> : null;
}
