import type { InboxMr } from '@relay/shared';
import type { Verdict } from './approval';
import type { Journey } from './journey';

/**
 * What a card's paper looks like. Each MR wears its condition on the surface, so the list can be read before any text:
 * red-pen marks for open threads (more threads, more marks), caution hatching when something blocks it, a torn edge for a
 * failed pipeline, a scan line while one runs, graph paper for a draft, aged paper when it has been open too long, and a
 * rubber stamp once it is approved or finished.
 */
export interface Skin {
  tone: 'plain' | 'yours' | 'ready' | 'done' | 'closed';
  /** Red-pen marks for open threads: 0 none, 1 one thread, 2 a few, 3 four or more. */
  marks: 0 | 1 | 2 | 3;
  hatch: null | 'diag' | 'cross';
  torn: boolean;
  running: boolean;
  draft: boolean;
  stale: boolean;
  stamp: null | 'approved' | 'merged' | 'closed';
}

const RUNNING = new Set(['running', 'pending', 'created', 'preparing', 'waiting_for_resource']);

export function cardSkin(m: InboxMr, v: Verdict, j: Journey): Skin {
  const finished = m.state === 'merged' || m.state === 'closed';
  const threads = m.unresolvedCount ?? 0;
  const status = m.headPipeline?.status ?? null;
  const held = j.stops.some(
    (st) => st.state === 'blocked' && (st.why.key === 'restack' || st.why.key === 'waitingParent'),
  );
  return {
    tone:
      m.state === 'merged'
        ? 'done'
        : m.state === 'closed'
          ? 'closed'
          : m.action.yours
            ? 'yours'
            : v.kind === 'approved'
              ? 'ready'
              : 'plain',
    marks: finished ? 0 : threads >= 4 ? 3 : threads >= 2 ? 2 : threads === 1 ? 1 : 0,
    hatch: finished ? null : m.hasConflicts ? 'cross' : held ? 'diag' : null,
    torn: !finished && status === 'failed',
    running: !finished && status !== null && RUNNING.has(status),
    draft: !finished && m.draft,
    stale: !finished && m.timing.phase === 'open' && m.timing.openFor?.level === 'red',
    stamp:
      m.state === 'merged'
        ? 'merged'
        : m.state === 'closed'
          ? 'closed'
          : v.kind === 'approved'
            ? 'approved'
            : null,
  };
}

/** A small seeded random source, so each card's marks and stamp angle are its own and stay put across renders. */
export function rng(key: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
