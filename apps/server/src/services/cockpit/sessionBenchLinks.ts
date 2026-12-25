import { SessionBenchLinkSchema, type SessionBenchLink } from '@relay/shared';
import { z } from 'zod';

/** Settings row (`state.<name>`) that keeps the links across restarts. */
export const BENCH_SESSION_LINKS_STATE = 'cockpit.benchSessions';
/** Old links beyond this are dropped; ended sessions are pruned as the session list is read. */
const MAX_LINKS = 200;

const StoredSchema = z.record(z.string(), SessionBenchLinkSchema);

/**
 * Which agent session works on which branch's Test Bench (Fix with AI, and the sessions that continue one). The session
 * reads that bench's findings and proposes changes to them; "Back to test device" goes there. A settings row: no
 * migration, and it survives a restart (the old `returnTo` lived in memory only).
 */
export class SessionBenchLinks {
  private links: Record<string, SessionBenchLink>;

  constructor(
    private readonly state: {
      load: () => unknown;
      save: (value: Record<string, SessionBenchLink> | undefined) => void;
    },
  ) {
    const parsed = StoredSchema.safeParse(state.load() ?? {});
    this.links = parsed.success ? parsed.data : {};
  }

  get(sessionId: string): SessionBenchLink | undefined {
    return this.links[sessionId];
  }

  set(sessionId: string, link: SessionBenchLink): void {
    const next = { ...this.links };
    delete next[sessionId];
    next[sessionId] = link;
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

  private save(): void {
    this.state.save(Object.keys(this.links).length > 0 ? this.links : undefined);
  }
}
