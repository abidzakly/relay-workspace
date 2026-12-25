import type { ConversationCommand, ConversationMode } from '@relay/shared';

export type ModelPick = Extract<ConversationCommand, { type: 'model' }>['model'];

/**
 * What the user picked in the header of a paused session: it waits here (this browser, per session) and goes out
 * with the reply that wakes the agent, so changing the picker does not start the agent by itself.
 */
export interface PausedPicks {
  mode?: ConversationMode;
  grill?: boolean;
  model?: ModelPick;
}

const key = (sessionId: string) => `cockpit-paused-picks:${sessionId}`;
const MODES: readonly string[] = ['ask', 'acceptEdits', 'plan'];
const MODELS: readonly string[] = ['default', 'opus', 'sonnet', 'haiku'];

export function readPausedPicks(sessionId: string): PausedPicks {
  try {
    const raw = localStorage.getItem(key(sessionId));
    if (!raw) return {};
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== 'object') return {};
    const out: PausedPicks = {};
    if (typeof v.mode === 'string' && MODES.includes(v.mode)) out.mode = v.mode as ConversationMode;
    if (v.grill === true) out.grill = true;
    if (typeof v.model === 'string' && MODELS.includes(v.model)) out.model = v.model as ModelPick;
    return out;
  } catch {
    return {};
  }
}

export function writePausedPicks(sessionId: string, picks: PausedPicks): void {
  try {
    const kept = Object.fromEntries(
      Object.entries(picks).filter(([, v]) => v !== undefined && v !== false),
    );
    if (Object.keys(kept).length === 0) localStorage.removeItem(key(sessionId));
    else localStorage.setItem(key(sessionId), JSON.stringify(kept));
  } catch {
    /* the picks still apply while the page is open */
  }
}

export function clearPausedPicks(sessionId: string): void {
  writePausedPicks(sessionId, {});
}

/** The commands a reply sends ahead of its message: the mode first, then the model. */
export function pausedPickCommands(picks: PausedPicks): ConversationCommand[] {
  const out: ConversationCommand[] = [];
  if (picks.mode) out.push({ type: 'mode', mode: picks.mode });
  if (picks.model) out.push({ type: 'model', model: picks.model });
  return out;
}
