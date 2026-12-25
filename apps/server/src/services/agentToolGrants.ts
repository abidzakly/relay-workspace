import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { ActionError } from './actionError';

/** A token not yet tied to a session (the session is still starting) stays usable this long. */
const UNBOUND_TTL_MS = 2 * 60_000;

export interface AgentToolGrant {
  write: boolean;
  sessionId: string | null;
  at: number;
  /** Meetings token only: the session may also call Relay's own tools (the voice assistant's chat). */
  relay?: boolean;
  /** Figma: the files the write tools may change. Unset or empty = no limit. */
  fileKeys?: string[];
}

/** Where the bound grants are kept between restarts (an encrypted setting). Unset = memory only. */
export interface GrantPersistence {
  load: () => string | undefined;
  save: (json: string | null) => void;
}

const SavedSchema = z.array(
  z.object({
    token: z.string().min(1),
    write: z.boolean(),
    sessionId: z.string().min(1),
    fileKeys: z.array(z.string()).optional(),
    relay: z.boolean().optional(),
  }),
);

/**
 * The per-session tokens of one of Relay's agent tool sets (Figma, meetings, Notion…). A token is valid while its session lives;
 * a kept session paused by a restart counts as living. Bound grants are saved, so a session the agent host kept
 * running, or one revived after a restart with the token it was started with, keeps its tools.
 */
export class AgentToolGrants {
  private readonly grants = new Map<string, AgentToolGrant>();

  constructor(
    private readonly d: {
      /** Ids of the sessions that are running or can resume. */
      liveSessions: () => Promise<string[]>;
      persist?: GrantPersistence | undefined;
      now?: () => number;
    },
  ) {
    const raw = d.persist?.load();
    if (!raw) return;
    try {
      for (const g of SavedSchema.parse(JSON.parse(raw))) {
        this.grants.set(g.token, {
          write: g.write,
          sessionId: g.sessionId,
          at: this.now(),
          ...(g.fileKeys?.length ? { fileKeys: g.fileKeys } : {}),
          ...(g.relay ? { relay: true } : {}),
        });
      }
    } catch {
      /* unreadable: start empty, like before a restart was survivable */
    }
  }

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  private save(): void {
    if (!this.d.persist) return;
    const bound = [...this.grants]
      .filter(([, g]) => g.sessionId !== null)
      .map(([token, g]) => ({
        token,
        write: g.write,
        sessionId: g.sessionId,
        ...(g.fileKeys?.length ? { fileKeys: g.fileKeys } : {}),
        ...(g.relay ? { relay: true } : {}),
      }));
    this.d.persist.save(bound.length > 0 ? JSON.stringify(bound) : null);
  }

  issue(write: boolean, opts: { relay?: boolean } = {}): string {
    const token = randomBytes(32).toString('base64url');
    this.grants.set(token, {
      write,
      sessionId: null,
      at: this.now(),
      ...(opts.relay ? { relay: true } : {}),
    });
    return token;
  }

  bind(token: string, sessionId: string): void {
    const g = this.grants.get(token);
    if (!g) return;
    g.sessionId = sessionId;
    this.save();
  }

  /** The grant of a running session, or null when it has none (started without these tools). */
  forSession(sessionId: string): AgentToolGrant | null {
    for (const g of this.grants.values()) if (g.sessionId === sessionId) return g;
    return null;
  }

  /**
   * Changes what a running session's token allows. The token stays the same, so the session's tool process keeps
   * working; the agent sees the new tool list once it starts again. False when the session has no grant.
   */
  change(sessionId: string, next: { write: boolean; fileKeys?: readonly string[] }): boolean {
    const g = this.forSession(sessionId);
    if (!g) return false;
    g.write = next.write;
    if (next.write && next.fileKeys?.length) g.fileKeys = [...next.fileKeys];
    else delete g.fileKeys;
    this.save();
    return true;
  }

  revoke(token: string): void {
    const g = this.grants.get(token);
    if (!this.grants.delete(token)) return;
    if (g?.sessionId) this.save();
  }

  async check(token: string | undefined): Promise<AgentToolGrant> {
    const g = token ? this.grants.get(token) : undefined;
    if (!g || !token) throw new ActionError(401, 'bad_token', 'Unknown session token.');
    if (g.sessionId === null) {
      if (this.now() - g.at > UNBOUND_TTL_MS) {
        this.grants.delete(token);
        throw new ActionError(401, 'bad_token', 'The session token expired.');
      }
      return g;
    }
    const live = await this.d.liveSessions();
    // Drop every grant whose session is gone, this one included.
    let dropped = false;
    for (const [t, x] of this.grants) {
      if (x.sessionId !== null && !live.includes(x.sessionId)) {
        this.grants.delete(t);
        dropped = true;
      }
    }
    if (dropped) this.save();
    if (!this.grants.has(token)) throw new ActionError(401, 'bad_token', 'The session has ended.');
    return g;
  }
}
