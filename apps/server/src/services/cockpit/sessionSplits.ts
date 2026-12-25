import { z } from 'zod';

/** Settings row (`state.<name>`) that keeps the links across restarts. */
export const SESSION_SPLITS_STATE = 'cockpit.sessionSplits';
/** Old links beyond this are dropped; ended sessions are pruned as the session list is read. */
const MAX_LINKS = 200;

const RefSchema = z.object({ id: z.string().max(64), title: z.string().max(300) });
const LinkSchema = z.object({
  reason: z.enum(['plan', 'fresh']),
  to: RefSchema.optional(),
  from: RefSchema.optional(),
  /** The user went back from this session to `to`, the one it continued: this one is kept to read. */
  back: z.boolean().optional(),
  /** The work came back here from that session ("Go back"): this one takes messages again. */
  returned: RefSchema.optional(),
});
export type SessionSplitLink = z.infer<typeof LinkSchema>;
const StoredSchema = z.record(z.string(), LinkSchema);

/**
 * Which session continues which: an approved plan that runs in a new session, or a full context that continues in
 * one. The old session takes no more messages and links to the new one; the new one links back. Kept in a settings
 * row like `MrSessionLinks`: no host change, no migration.
 */
export class SessionSplits {
  private links: Record<string, SessionSplitLink>;

  constructor(
    private readonly state: {
      load: () => unknown;
      save: (value: Record<string, SessionSplitLink> | undefined) => void;
    },
  ) {
    const parsed = StoredSchema.safeParse(state.load() ?? {});
    this.links = parsed.success ? parsed.data : {};
  }

  get(sessionId: string): SessionSplitLink | undefined {
    return this.links[sessionId];
  }

  /** `from` continues in `to`. */
  link(
    reason: SessionSplitLink['reason'],
    from: { id: string; title: string },
    to: { id: string; title: string },
  ): void {
    const next = { ...this.links };
    const { returned: _returned, ...was } = next[from.id] ?? {};
    next[from.id] = { ...was, reason, to };
    next[to.id] = { ...next[to.id], reason, from };
    this.links = Object.fromEntries(Object.entries(next).slice(-MAX_LINKS));
    this.save();
  }

  /**
   * "Go back": the work returns from `to` (which continued `from`) to `from`. `from` takes messages again; `to` now
   * points back at `from` and is kept to read.
   */
  goBack(from: { id: string; title: string }, to: { id: string; title: string }): void {
    const next = { ...this.links };
    const old = next[from.id];
    const reason = old?.reason ?? next[to.id]?.reason ?? 'plan';
    next[from.id] = {
      reason,
      ...(old?.from ? { from: old.from } : {}),
      returned: to,
    };
    next[to.id] = { ...next[to.id], reason, to: from, back: true };
    this.links = Object.fromEntries(Object.entries(next).slice(-MAX_LINKS));
    this.save();
  }

  /** Drops links of sessions the host no longer has. */
  prune(sessionIds: ReadonlySet<string>): void {
    const kept = Object.entries(this.links).filter(([id]) => sessionIds.has(id));
    if (kept.length === Object.keys(this.links).length) return;
    this.links = Object.fromEntries(kept);
    this.save();
  }

  /** Rewrites the session titles the links keep a copy of. */
  renameAll(rename: (title: string) => string): void {
    let touched = false;
    const next: Record<string, SessionSplitLink> = {};
    for (const [id, l] of Object.entries(this.links)) {
      const out: SessionSplitLink = { ...l };
      for (const k of ['to', 'from', 'returned'] as const) {
        const was = l[k];
        if (!was) continue;
        const title = rename(was.title);
        if (title !== was.title) touched = true;
        out[k] = { ...was, title };
      }
      next[id] = out;
    }
    if (!touched) return;
    this.links = next;
    this.save();
  }

  private save(): void {
    this.state.save(Object.keys(this.links).length > 0 ? this.links : undefined);
  }
}
