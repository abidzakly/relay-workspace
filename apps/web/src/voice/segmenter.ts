/**
 * Cuts the microphone into short phrases while Jarvis waits for its name or talks (barge-in). Pure: frames and their
 * loudness in, finished phrases out, so it can be tested without a microphone.
 *
 * While Jarvis talks, its own voice leaks into the microphone (echo cancellation removes most, not all). Measured
 * against the quiet-room floor that leak counts as speech, so a phrase never ended: every clip ran to its cap and the
 * call check never saw one. While talking, the threshold therefore also sits above the leak's running level, and a
 * phrase is cut sooner.
 */

export const PHRASE_END_MS = 450;
export const MAX_PHRASE_MS = 2500;
/**
 * While Jarvis talks: a call ("Hey Jarvis", "Ok Jarvis, lanjut") fits well within this; a longer clip is cut here so it
 * is checked quickly.
 */
export const TALK_PHRASE_MAX_MS = 3000;
export const MIN_PHRASE_MS = 350;

export interface Phrase {
  clip: Float32Array;
  /** The clip's length. */
  ms: number;
  /** Of which speech (the clip minus its quiet tail). */
  spokeMs: number;
  /** Jarvis was talking while it was said. */
  talking: boolean;
}

const join = (parts: Float32Array[]): Float32Array => {
  const out = new Float32Array(parts.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of parts) {
    out.set(c, o);
    o += c.length;
  }
  return out;
};

export class Segmenter {
  /** The quiet room's level. */
  floor = 0.01;
  /** The running level of Jarvis's own voice in the microphone, while it talks. */
  echo = 0;
  private seg: Float32Array[] = [];
  private segMs = 0;
  private quiet = 0;
  private talking = false;

  /** Louder than the room, and while Jarvis talks clearly louder than its leak. */
  loud(level: number, talking: boolean): boolean {
    const room = level > this.floor * 3 + 0.01;
    return talking ? room && level > this.echo * 2.2 : room;
  }

  /** Adapts the room floor from a quiet frame (also used by the command capture). */
  adaptFloor(level: number): void {
    this.floor = Math.max(0.004, this.floor * 0.97 + level * 0.03);
  }

  /** Drops a half-heard phrase (a conversation took the microphone). */
  reset(): void {
    this.seg = [];
    this.segMs = 0;
    this.quiet = 0;
  }

  /** One frame; returns a finished phrase worth checking, or null. */
  push(f: Float32Array, level: number, ms: number, talking: boolean): Phrase | null {
    if (talking !== this.talking) {
      // Jarvis started or stopped talking: a phrase measured the other way would be cut wrong.
      this.talking = talking;
      this.echo = talking ? level : 0;
      this.reset();
    }
    // The leak's level follows every frame while it talks: it rises with the reply and falls in its pauses. Your
    // voice near the microphone stays well above twice its average.
    if (talking) this.echo = this.echo * 0.95 + level * 0.05;
    const loud = this.loud(level, talking);
    if (!loud && this.seg.length === 0) {
      if (!talking) this.adaptFloor(level);
      return null;
    }
    this.seg.push(f);
    this.segMs += ms;
    this.quiet = loud ? 0 : this.quiet + ms;
    const cap = talking ? TALK_PHRASE_MAX_MS : MAX_PHRASE_MS;
    const ending = this.quiet >= PHRASE_END_MS || this.segMs >= cap;
    if (!ending) return null;
    const phrase: Phrase = {
      clip: join(this.seg),
      ms: this.segMs,
      spokeMs: this.segMs - this.quiet,
      talking,
    };
    this.reset();
    return phrase.spokeMs >= MIN_PHRASE_MS ? phrase : null;
  }
}
