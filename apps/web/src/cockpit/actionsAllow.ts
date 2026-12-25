import type { RelayAction } from '@relay/shared';
import type { ComposerMode } from '@/lib/chatApi';
import { asksForChange } from './suggest/heuristics';

/**
 * Suggested replies that ask for a change, clicked in Chat (read-only) mode: they switch the session to Allow
 * everything before they are sent. The agent marks them (`mode: 'acceptEdits'`); without the mark, the composer's own
 * change rule reads the text. "Don't ask again in this chat" lives here, per session, in this browser; it lapses when
 * the user sets the chat back to Chat by hand. "In all chats" is the `agentModels.actionsAutoAllow` setting.
 */

export function needsAllow(a: RelayAction, mode: ComposerMode): boolean {
  if (mode !== 'ask' || a.kind !== 'reply') return false;
  return a.mode === 'acceptEdits' || asksForChange(a.text);
}

const keyOf = (sessionId: string) => `cockpit-actions-allow:${sessionId}`;

export function chatAllows(sessionId: string): boolean {
  try {
    return localStorage.getItem(keyOf(sessionId)) === '1';
  } catch {
    return false;
  }
}

export function setChatAllows(sessionId: string, on: boolean): void {
  try {
    if (on) localStorage.setItem(keyOf(sessionId), '1');
    else localStorage.removeItem(keyOf(sessionId));
  } catch {
    /* storage off: the dialog simply asks again */
  }
}
