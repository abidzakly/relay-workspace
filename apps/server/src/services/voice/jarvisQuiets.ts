import { z } from 'zod';
import { JARVIS_QUIET_MAX_MS, JarvisQuietSchema, type JarvisQuiet } from '@relay/shared';
import type { ConfigStore } from '../../config/store';

/** The settings row holding the quiets (one JSON row, like the notes). */
export const JARVIS_QUIETS_STATE = 'voice.jarvisQuiets';

const StateSchema = z.array(JarvisQuietSchema);

/**
 * The chats and MRs Jarvis was asked to keep quiet about ("quiet about the login chat"). Each one ends when the user
 * lifts it, when its MR merges or closes, or a day later. Only Jarvis's spoken reports skip them: toasts and push are
 * unchanged. Kept in a settings row, so a restart keeps them.
 */
export class JarvisQuiets {
  constructor(
    private readonly config: Pick<ConfigStore, 'getState' | 'setState'>,
    private readonly now: () => number = Date.now,
  ) {}

  private read(): JarvisQuiet[] {
    const parsed = StateSchema.safeParse(this.config.getState<unknown>(JARVIS_QUIETS_STATE) ?? []);
    return parsed.success ? parsed.data : [];
  }

  /** The quiets still running, soonest to end first. Ended ones are dropped from the row as they are seen. */
  list(): JarvisQuiet[] {
    const all = this.read();
    const live = all.filter((q) => q.until > this.now());
    if (live.length !== all.length) this.config.setState(JARVIS_QUIETS_STATE, live);
    return live.sort((a, b) => a.until - b.until);
  }

  has(key: string): boolean {
    return this.list().some((q) => q.key === key);
  }

  /** Start (or renew) a quiet for a day, or for `forMs` when shorter. */
  add(key: string, label: string, forMs: number = JARVIS_QUIET_MAX_MS): JarvisQuiet {
    const quiet: JarvisQuiet = {
      key,
      label: label.slice(0, 200),
      until: this.now() + Math.min(Math.max(forMs, 60_000), JARVIS_QUIET_MAX_MS),
    };
    this.config.setState(JARVIS_QUIETS_STATE, [...this.list().filter((q) => q.key !== key), quiet]);
    return quiet;
  }

  /** End one quiet; the one that ended, or null when there was none. */
  remove(key: string): JarvisQuiet | null {
    const all = this.list();
    const hit = all.find((q) => q.key === key) ?? null;
    if (hit)
      this.config.setState(
        JARVIS_QUIETS_STATE,
        all.filter((q) => q.key !== key),
      );
    return hit;
  }
}
