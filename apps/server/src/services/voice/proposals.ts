/**
 * A change the model asked for by voice, parked on the server until the user says yes. The model only ever fills this
 * in (through a write tool); the closure that does the change is run by the confirm gate after the user's own answer,
 * so no tool call, prompt or reply can confirm it.
 */
export interface Proposal {
  /** What will happen, as the end of "Do you want me to …?" in each language. */
  summary: { en: string; id: string };
  /** Does the change; returns the spoken result. */
  run: (lang: 'id' | 'en') => Promise<string>;
  /** Destroys or closes something: always asks twice. */
  double?: boolean;
  /** Stops something: "yes, stop it" / "ya, hentikan" counts as a yes rather than a no. */
  stops?: boolean;
}

export class Proposals {
  private current: { p: Proposal; at: number } | null = null;

  constructor(
    private readonly ttlMs = 5 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** One proposal at a time: a new one replaces the old. */
  set(p: Proposal): void {
    this.current = { p, at: this.now() };
  }

  /** The parked proposal, once; nothing when it is older than the time to answer. */
  take(): Proposal | null {
    const c = this.current;
    this.current = null;
    return c && this.now() - c.at <= this.ttlMs ? c.p : null;
  }

  clear(): void {
    this.current = null;
  }
}
