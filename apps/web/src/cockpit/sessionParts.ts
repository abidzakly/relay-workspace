import type { CockpitSession } from '@relay/shared';

/** The fields the parts of a piece of work are read from. */
export type PartFields = Pick<
  CockpitSession,
  'id' | 'state' | 'restorable' | 'startedAt' | 'continuedIn' | 'continuedFrom' | 'cameBackFrom'
>;

/**
 * Where a session stands, the same in every list and header:
 * `active` takes messages (its finer word comes from `helperState`), `paused` = its agent stopped and starts again on
 * your reply, `moved` = the work moved on to another part (kept to read), `ended` = it takes nothing any more.
 */
export type PartState = 'active' | 'paused' | 'moved' | 'ended';

export function partState(s: Pick<PartFields, 'state' | 'restorable' | 'continuedIn'>): PartState {
  if (s.continuedIn) return 'moved';
  if (s.state === 'exited') return s.restorable ? 'paused' : 'ended';
  return 'active';
}

/**
 * How a row draws a session: a paused part looks like an idle one (gray dot or person, the helper's word), since
 * every agent pauses after a while; moved-on and ended parts keep their own icon and word.
 */
export function shownPartState(
  s: Pick<PartFields, 'state' | 'restorable' | 'continuedIn'>,
): Exclude<PartState, 'paused'> {
  const ps = partState(s);
  return ps === 'paused' ? 'active' : ps;
}

/** The suffix older Relays added to a continuation's name. */
const SPLIT_SUFFIX = / · (?:run|cont\.)$/;

/** A title without the old ` · run` / ` · cont.` suffix: every part of a piece of work keeps the same name. */
export function baseTitle(title: string): string {
  return title.replace(SPLIT_SUFFIX, '');
}

/** One piece of work: its parts, oldest first, and the one that takes messages. */
export interface PartChain<S extends PartFields> {
  /** Oldest first: Part 1 is `parts[0]`. */
  parts: S[];
  live: S;
}

/** A session's place in its chain. `total` 1 = a session that never split. */
export interface PartInfo<S extends PartFields> {
  n: number;
  total: number;
  chain: PartChain<S>;
}

/**
 * The rows a grouped list shows: each piece of work once, as its live part. A part whose live part is not among `rows`
 * (filtered out) stands on its own.
 */
export function foldParts<S extends PartFields>(
  rows: readonly S[],
  parts: ReadonlyMap<string, PartInfo<S>>,
): S[] {
  const shown = new Set(rows.map((s) => s.id));
  return rows.filter((s) => {
    const live = parts.get(s.id)?.chain.live;
    return !live || live.id === s.id || !shown.has(live.id);
  });
}

/** The parts folded under a live part, the nearest first. Empty for a part that is not live or never split. */
export function earlierParts<S extends PartFields>(
  s: S,
  parts: ReadonlyMap<string, PartInfo<S>>,
): S[] {
  const info = parts.get(s.id);
  if (!info || info.chain.live.id !== s.id) return [];
  return info.chain.parts.filter((p) => p.id !== s.id).reverse();
}

/**
 * Every part of `s`'s work when `s` is its live part and the work has earlier parts: ending it may end them all.
 * Null otherwise (an earlier part ends on its own).
 */
export function chainToEnd<S extends PartFields>(s: S, sessions: readonly S[]): S[] | null {
  const info = partsOf(sessions).get(s.id);
  if (!info || info.total < 2 || info.chain.live.id !== s.id) return null;
  return info.chain.parts;
}

/**
 * Groups sessions into pieces of work by their split links (continued in / from, came back from), numbered by when
 * each part started. The live part is the one the work did not move on from: after "Go back" that is the earlier one.
 * Links to sessions no longer listed are ignored.
 */
export function partsOf<S extends PartFields>(sessions: readonly S[]): Map<string, PartInfo<S>> {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const root = new Map<string, string>();
  const find = (id: string): string => {
    let r = id;
    while (root.get(r) !== r) r = root.get(r) ?? r;
    root.set(id, r);
    return r;
  };
  for (const s of sessions) root.set(s.id, s.id);
  for (const s of sessions) {
    for (const other of [s.continuedIn, s.continuedFrom, s.cameBackFrom]) {
      if (!other || !byId.has(other.id)) continue;
      const a = find(s.id);
      const b = find(other.id);
      if (a !== b) root.set(a, b);
    }
  }
  const groups = new Map<string, S[]>();
  for (const s of sessions) {
    const r = find(s.id);
    groups.set(r, [...(groups.get(r) ?? []), s]);
  }
  const out = new Map<string, PartInfo<S>>();
  for (const members of groups.values()) {
    const parts = [...members].sort((a, b) => a.startedAt - b.startedAt);
    const open = parts.filter((s) => !s.continuedIn);
    const live = open.at(-1) ?? parts.at(-1)!;
    const chain = { parts, live };
    parts.forEach((s, i) => out.set(s.id, { n: i + 1, total: parts.length, chain }));
  }
  return out;
}
