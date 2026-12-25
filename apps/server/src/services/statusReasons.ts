import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { needsStatusReason, normalizeName } from '@relay/shared';
import type { AppDb } from '../db';
import { schema } from '../db';

/** Audit actions that move a card to another status. */
const STATUS_ACTIONS = ['card.status', 'card.bulkReady.item'];

/**
 * Why each card sits where it is: for every card in one of `reasonStatuses`, the reason of Relay's latest status write
 * for it, when that write put it in its current status. A card moved there in Notion directly, or whose latest Relay
 * write was to another status, gets no entry. Reads the local audit log only.
 */
export function latestStatusReasons(
  app: AppDb,
  cards: readonly { id: string; status: string | null }[],
  reasonStatuses: readonly string[],
): Map<string, string> {
  const held = cards.filter((c) => needsStatusReason(c.status, reasonStatuses));
  const out = new Map<string, string>();
  if (held.length === 0) return out;
  const t = schema.auditLog;
  const rows = app.db
    .select({ targetId: t.targetId, after: t.after })
    .from(t)
    .where(
      and(
        eq(t.targetType, 'card'),
        inArray(t.action, STATUS_ACTIONS),
        inArray(
          t.targetId,
          held.map((c) => c.id),
        ),
        eq(t.dryRun, false),
        isNull(t.undoneAt),
      ),
    )
    .orderBy(desc(t.id))
    .all();
  const statusOf = new Map(held.map((c) => [c.id, c.status] as const));
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.targetId)) continue;
    seen.add(r.targetId);
    const after = r.after as { status?: unknown; reason?: unknown } | null;
    const current = statusOf.get(r.targetId);
    if (
      after &&
      typeof after.reason === 'string' &&
      typeof after.status === 'string' &&
      current &&
      normalizeName(after.status) === normalizeName(current)
    ) {
      out.set(r.targetId, after.reason);
    }
  }
  return out;
}
