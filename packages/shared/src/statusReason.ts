import { normalizeName } from './connectionTest';

/** Longest reason Relay accepts (Notion caps one rich-text item at 2000 characters, the prefix included). */
export const STATUS_REASON_MAX = 1000;

/**
 * Whether moving a card to `status` needs a reason (`notion.reasonStatuses`, e.g. Hold and Blocked).
 * Names compare case/space-insensitively, like every other status name.
 */
export function needsStatusReason(
  status: string | null | undefined,
  reasonStatuses: readonly string[],
): boolean {
  if (!status) return false;
  const key = normalizeName(status);
  return reasonStatuses.some((s) => normalizeName(s) === key);
}

/** The Notion comment Relay posts before it moves a card to a status that needs a reason. Always English. */
export function statusReasonComment(status: string, reason: string): string {
  return `Moved to ${status}: ${reason.trim()}`;
}
