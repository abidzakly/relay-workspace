import {
  SessionFigmaLinkSchema,
  parseFigmaUrl,
  uniqueLabel,
  type FigmaLink,
  type SessionFigmaLink,
} from '@relay/shared';
import { z } from 'zod';

/** Settings row (`state.<name>`) that keeps each session's Figma labels across restarts. */
export const SESSION_FIGMA_STATE = 'cockpit.figmaLinks';
/** Sessions kept; ended sessions are pruned as the session list is read. */
const MAX_SESSIONS = 200;

const StoredSchema = z.record(z.string(), z.array(SessionFigmaLinkSchema));

/**
 * The Figma nodes a cockpit session knows by label: the links of its Start dialog, then those of each finding sent
 * to it. Its chat and its answers mention them as `@figma:<label>`. Kept in a settings row: no host change, no
 * migration.
 */
export class SessionFigmaLinks {
  private links: Record<string, SessionFigmaLink[]>;

  constructor(
    private readonly state: {
      load: () => unknown;
      save: (value: Record<string, SessionFigmaLink[]> | undefined) => void;
    },
  ) {
    const parsed = StoredSchema.safeParse(state.load() ?? {});
    this.links = parsed.success ? parsed.data : {};
  }

  get(sessionId: string): SessionFigmaLink[] {
    return this.links[sessionId] ?? [];
  }

  /**
   * Adds links to a session. A node it already knows keeps its label; a label taken by another node gets a `-2`
   * suffix. Returns each given label mapped to the one the session uses, so mentions can be rewritten.
   */
  add(sessionId: string, links: readonly FigmaLink[]): Map<string, string> {
    const have = [...this.get(sessionId)];
    const renamed = new Map<string, string>();
    for (const l of links) {
      const p = parseFigmaUrl(l.url);
      if (!p?.nodeId) continue;
      const same = have.find((h) => h.fileKey === p.fileKey && h.nodeId === p.nodeId);
      if (same) {
        renamed.set(l.label, same.label);
        continue;
      }
      const label = uniqueLabel(
        l.label,
        have.map((h) => h.label),
      );
      have.push({ label, url: l.url, fileKey: p.fileKey, nodeId: p.nodeId, auto: l.auto });
      renamed.set(l.label, label);
    }
    const next = { ...this.links };
    delete next[sessionId];
    if (have.length > 0) next[sessionId] = have;
    this.links = Object.fromEntries(Object.entries(next).slice(-MAX_SESSIONS));
    this.save();
    return renamed;
  }

  /** Drops the labels of sessions the host no longer has. */
  prune(sessionIds: ReadonlySet<string>): void {
    const kept = Object.entries(this.links).filter(([id]) => sessionIds.has(id));
    if (kept.length === Object.keys(this.links).length) return;
    this.links = Object.fromEntries(kept);
    this.save();
  }

  private save(): void {
    this.state.save(Object.keys(this.links).length > 0 ? this.links : undefined);
  }
}
