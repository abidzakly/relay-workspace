/**
 * How the user cut in while Jarvis was thinking: its name (answer: listen), a skip word (listen), a stop word (end the
 * conversation) or talking over it (your words are the next request).
 */
export type CutIn = 'name' | 'skip' | 'stop' | 'over';

export type Thought<T> = { answer: T } | { cut: CutIn };

/**
 * Waits for Jarvis's answer, unless the user cuts in first. `cut` ends the wait at once and asks the server to stop
 * the turn (`cancel`); the answer that still arrives is dropped, and a late failure is swallowed.
 */
export function thinkUntilCut<T>(
  asked: Promise<T>,
  o: { cancel: () => Promise<unknown>; onCut?: (how: CutIn) => void },
): { cut: (how: CutIn) => void; result: Promise<Thought<T>> } {
  let done = false;
  let cutWith: ((how: CutIn) => void) | null = null;
  const cutIn = new Promise<Thought<T>>((resolve) => {
    cutWith = (how) => resolve({ cut: how });
  });
  const result = Promise.race([asked.then((answer): Thought<T> => ({ answer })), cutIn]).finally(
    () => {
      done = true;
    },
  );
  return {
    result,
    cut: (how) => {
      if (done) return;
      done = true;
      asked.catch(() => undefined); // dropped: its failure is no longer news
      void o.cancel().catch(() => undefined);
      o.onCut?.(how);
      cutWith?.(how);
    },
  };
}

/** What the next ask says about the last one: the reply cut off after `spoken`, or the request stopped unanswered. */
export function interruptedFor(
  spoken: string | null,
  stoppedAsk: string | null,
): { spoken: string; asked?: string } | undefined {
  if (!spoken && !stoppedAsk) return undefined;
  return { spoken: spoken ?? '', ...(stoppedAsk ? { asked: stoppedAsk } : {}) };
}
