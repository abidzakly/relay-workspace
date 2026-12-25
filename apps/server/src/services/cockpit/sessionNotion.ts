import { SessionNotionDocSchema, uniqueLabel, type SessionNotionDoc } from '@relay/shared';
import { z } from 'zod';

/** Settings row (`state.<name>`) that keeps each session's Notion doc labels across restarts. */
export const SESSION_NOTION_STATE = 'cockpit.notionDocs';
/** Sessions kept; ended sessions are pruned as the session list is read. */
const MAX_SESSIONS = 200;

const StoredSchema = z.record(z.string(), z.array(SessionNotionDocSchema));

/**
 * The Notion docs a cockpit session knows by label: those of its Start dialog, then those attached in its chat. Its
 * chat mentions them as `@notion:<label>`, and the notion tools work only for a session that has at least one. Kept in
 * a settings row: no host change, no migration.
 */
export class SessionNotionDocs {
  private docs: Record<string, SessionNotionDoc[]>;

  constructor(
    private readonly state: {
      load: () => unknown;
      save: (value: Record<string, SessionNotionDoc[]> | undefined) => void;
    },
  ) {
    const parsed = StoredSchema.safeParse(state.load() ?? {});
    this.docs = parsed.success ? parsed.data : {};
  }

  get(sessionId: string): SessionNotionDoc[] {
    return this.docs[sessionId] ?? [];
  }

  /**
   * Adds docs to a session. A page it already knows keeps its label (and takes the newer snapshot path); a label taken
   * by another page gets a `-2` suffix. Returns each given label mapped to the one the session uses.
   */
  add(sessionId: string, docs: readonly SessionNotionDoc[]): Map<string, string> {
    const have = [...this.get(sessionId)];
    const renamed = new Map<string, string>();
    for (const d of docs) {
      const i = have.findIndex((h) => h.pageId === d.pageId);
      if (i >= 0) {
        have[i] = { ...have[i]!, title: d.title, path: d.path ?? have[i]!.path };
        renamed.set(d.label, have[i]!.label);
        continue;
      }
      const label = uniqueLabel(
        d.label,
        have.map((h) => h.label),
      );
      have.push({ ...d, label });
      renamed.set(d.label, label);
    }
    const next = { ...this.docs };
    delete next[sessionId];
    if (have.length > 0) next[sessionId] = have;
    this.docs = Object.fromEntries(Object.entries(next).slice(-MAX_SESSIONS));
    this.save();
    return renamed;
  }

  /** Drops the docs of sessions the host no longer has. */
  prune(sessionIds: ReadonlySet<string>): void {
    const kept = Object.entries(this.docs).filter(([id]) => sessionIds.has(id));
    if (kept.length === Object.keys(this.docs).length) return;
    this.docs = Object.fromEntries(kept);
    this.save();
  }

  private save(): void {
    this.state.save(Object.keys(this.docs).length > 0 ? this.docs : undefined);
  }
}
