import {
  CHAT_LEFTOVER_GRACE_DAYS,
  CHAT_STORAGE_IDLE_DAYS,
  CHAT_STORAGE_TOP_N,
  type ChatLeftover,
  type ChatStorageItem,
} from '@relay/shared';
import type { PlannedCandidate } from './rules';

/** Chat storage rules. Pure, no AI: sizes and dates only. */

const DAY = 24 * 60 * 60 * 1000;

/** The two suggestion lists of every scan: the heaviest chats, and chats nobody touched for a while. */
export function suggestChats(
  chats: readonly ChatStorageItem[],
  now: number,
): { biggest: string[]; idle: string[] } {
  const biggest = [...chats]
    .filter((c) => c.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, CHAT_STORAGE_TOP_N)
    .map((c) => c.id);
  const idle = chats
    .filter((c) => !c.busy && now - c.lastActiveAt >= CHAT_STORAGE_IDLE_DAYS * DAY)
    .sort((a, b) => a.lastActiveAt - b.lastActiveAt)
    .map((c) => c.id);
  return { biggest, idle };
}

/**
 * Leftover agent transcripts (of chats Relay already ended) and Slim backups: safe once untouched for the grace
 * period, so the daily safe run may take them.
 */
export function chatLeftoverCandidates(
  items: readonly ChatLeftover[],
  now: number,
): PlannedCandidate[] {
  const out: PlannedCandidate[] = [];
  for (const it of items) {
    const age = now - it.mtimeMs;
    if (age < CHAT_LEFTOVER_GRACE_DAYS * DAY) continue;
    const days = Math.floor(age / DAY);
    out.push({
      id: `chat:${it.id}`,
      category: it.kind === 'backup' ? 'slim-backups' : 'transcripts',
      tier: 'safe',
      label: it.label,
      reason:
        it.kind === 'backup'
          ? `Backup Slim made ${days} d ago`
          : `No kept chat uses it, last changed ${days} d ago`,
      bytes: it.bytes,
      where: it.engine === 'cursor' ? 'Cursor chats' : 'Claude transcripts',
      action: { on: 'chat-leftover', id: it.id },
    });
  }
  return out;
}
