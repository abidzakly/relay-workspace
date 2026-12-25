import type { ConversationEvent } from '@relay/shared';

/** One session-stream line, stamped with when it was written, so a replay shows the original time. */
export function eventLine(e: ConversationEvent, now: number = Date.now()): string {
  return `${JSON.stringify({ ...e, at: e.at ?? now })}\n`;
}
