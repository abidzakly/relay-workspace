/** The filler lines' keys under `voice.filler` (small talk and plain ones, mixed). */
export const FILLER_KEYS = ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8'] as const;
export type FillerKey = (typeof FILLER_KEYS)[number];

/** The first filler after this long without an answer, then one every `FILLER_EVERY_MS`. */
export const FILLER_FIRST_MS = 4_000;
export const FILLER_EVERY_MS = 10_000;

/** A random key, never the one said last. */
export function pickFiller(last: FillerKey | null, rand: () => number = Math.random): FillerKey {
  const pool = FILLER_KEYS.filter((k) => k !== last);
  return pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))]!;
}

/**
 * Talk while Jarvis thinks: after `firstMs` without an answer say a line, then one every `everyMs` (counted from the
 * end of the line said, so two lines never overlap). `stop()` ends it and resolves once the line being said is done,
 * so the answer never talks over a filler.
 */
export function startFillers(o: {
  line: () => string;
  speak: (text: string) => Promise<void>;
  firstMs?: number;
  everyMs?: number;
}): { stop: () => Promise<void> } {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let current: Promise<void> = Promise.resolve();
  const tick = () => {
    timer = null;
    if (stopped) return;
    current = o
      .speak(o.line())
      .catch(() => undefined)
      .then(() => {
        if (!stopped) timer = setTimeout(tick, o.everyMs ?? FILLER_EVERY_MS);
      });
  };
  timer = setTimeout(tick, o.firstMs ?? FILLER_FIRST_MS);
  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
      return current;
    },
  };
}
