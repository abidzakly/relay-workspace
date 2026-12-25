import type { FindTimeGuest, FreeSlot } from '@relay/shared';
import type { HttpClient } from '../httpClient';
import { wallAt, zonedEpoch } from './zoned';

/** A busy stretch, epoch ms, end exclusive. */
export interface Busy {
  start: number;
  end: number;
}

const MIN = 60_000;
/** Slots start on the quarter hour. */
const STEP = 15 * MIN;
/** A break kept before and after other meetings, when the day allows it. */
const BREAK = 10 * MIN;
/** Two suggestions this close together are one choice: the next one is looked for later. */
const SPREAD = 60 * MIN;
/** Suggestions on one day, so the choices cover more than one day. */
const PER_DAY = 2;

export interface SlotOptions {
  from: number;
  to: number;
  /** Minutes. */
  length: number;
  timeZone: string;
  /** Minutes after midnight in `timeZone`. */
  dayStart: number;
  dayEnd: number;
  weekends: boolean;
  count: number;
}

const overlaps = (s: number, e: number, busy: Busy[], pad: number) =>
  busy.some((b) => b.start < e + pad && b.end > s - pad);

/**
 * Free slots of `length` inside working hours, earliest first. Slots with a break around them come first; when there
 * are not enough, back-to-back ones fill in (`tight`). At most {@link PER_DAY} a day, an hour apart. Pure.
 */
export function freeSlots(busy: Busy[], o: SlotOptions): FreeSlot[] {
  const len = o.length * MIN;
  const sorted = [...busy].sort((a, b) => a.start - b.start);
  const candidates: number[] = [];
  let t = Math.ceil(o.from / STEP) * STEP;
  // At most 21 days of quarter hours: ~2000 checks.
  while (t + len <= o.to && candidates.length < 4000) {
    const w = wallAt(t, o.timeZone);
    const minute = w.hour * 60 + w.minute;
    const weekday = w.weekday !== 0 && w.weekday !== 6;
    if ((o.weekends || weekday) && minute >= o.dayStart && minute + o.length <= o.dayEnd) {
      candidates.push(t);
    }
    t += STEP;
  }
  const dayOf = (ms: number) => {
    const w = wallAt(ms, o.timeZone);
    return `${w.year}-${w.month}-${w.day}`;
  };
  const picked: FreeSlot[] = [];
  const take = (pad: number) => {
    for (const s of candidates) {
      if (picked.length >= o.count) return;
      const e = s + len;
      if (overlaps(s, e, sorted, pad)) continue;
      if (picked.some((p) => Math.abs(p.start - s) < len + SPREAD)) continue;
      if (picked.filter((p) => dayOf(p.start) === dayOf(s)).length >= PER_DAY) continue;
      picked.push({ start: s, end: e, tight: pad === 0 && overlaps(s, e, sorted, BREAK) });
    }
  };
  take(BREAK);
  if (picked.length < o.count) take(0);
  return picked.sort((a, b) => a.start - b.start);
}

/** Midnight to midnight around the search, in the zone: a whole day's busy times, not cut at `from`. */
export function dayBounds(from: number, to: number, tz: string): { from: number; to: number } {
  const a = wallAt(from, tz);
  const b = wallAt(to, tz);
  return {
    from: zonedEpoch({ ...a, hour: 0, minute: 0, second: 0 }, tz),
    to: zonedEpoch({ ...b, hour: 23, minute: 59, second: 59 }, tz),
  };
}

const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

const time = (v: unknown): number | null => {
  if (typeof v !== 'string') return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
};

export interface GuestBusy {
  busy: Map<string, Busy[]>;
  guests: FindTimeGuest[];
}

/** Google `freeBusy.query` response -> busy times per guest. A guest with errors does not share it. Pure. */
export function parseGoogleFreeBusy(json: unknown, emails: string[], via: string): GuestBusy {
  const cals = rec(rec(json).calendars);
  const busy = new Map<string, Busy[]>();
  const guests: FindTimeGuest[] = emails.map((email) => {
    const c = rec(cals[email]);
    const errors = Array.isArray(c.errors) ? c.errors : [];
    if (!cals[email] || errors.length > 0) return { email, state: 'hidden', via };
    const list: Busy[] = [];
    for (const b of Array.isArray(c.busy) ? c.busy : []) {
      const s = time(rec(b).start);
      const e = time(rec(b).end);
      if (s !== null && e !== null && e > s) list.push({ start: s, end: e });
    }
    busy.set(email, list);
    return { email, state: 'checked', via };
  });
  return { busy, guests };
}

/** Asks Google when these people are busy (at most 50 a call; the caller sends fewer). */
export async function googleFreeBusy(
  http: HttpClient,
  token: string,
  emails: string[],
  range: { from: number; to: number },
  via: string,
): Promise<GuestBusy> {
  const res = await http.send({
    method: 'POST',
    url: 'https://www.googleapis.com/calendar/v3/freeBusy',
    headers: { authorization: `Bearer ${token}` },
    body: {
      timeMin: new Date(range.from).toISOString(),
      timeMax: new Date(range.to).toISOString(),
      items: emails.map((id) => ({ id })),
    },
  });
  if (res.status !== 200) throw new Error(`Google free/busy answered HTTP ${res.status}`);
  return parseGoogleFreeBusy(res.json, emails, via);
}

/**
 * Graph `getSchedule` response (times asked in UTC) -> busy times per guest. Free and "working elsewhere" are not
 * busy; tentative is. Pure.
 */
export function parseGraphSchedule(json: unknown, emails: string[], via: string): GuestBusy {
  const info = Array.isArray(rec(json).value) ? (rec(json).value as unknown[]) : [];
  const byId = new Map(
    info.map((i) => [String(rec(i).scheduleId ?? '').toLowerCase(), rec(i)] as const),
  );
  const busy = new Map<string, Busy[]>();
  const utc = (v: unknown) => {
    const d = rec(v).dateTime;
    return typeof d === 'string' ? time(/[zZ]|[+-]\d\d:\d\d$/.test(d) ? d : `${d}Z`) : null;
  };
  const guests: FindTimeGuest[] = emails.map((email) => {
    const i = byId.get(email);
    if (!i || i.error) return { email, state: 'hidden', via };
    const list: Busy[] = [];
    for (const it of Array.isArray(i.scheduleItems) ? i.scheduleItems : []) {
      const status = String(rec(it).status ?? '').toLowerCase();
      if (status === 'free' || status === 'workingelsewhere') continue;
      const s = utc(rec(it).start);
      const e = utc(rec(it).end);
      if (s !== null && e !== null && e > s) list.push({ start: s, end: e });
    }
    busy.set(email, list);
    return { email, state: 'checked', via };
  });
  return { busy, guests };
}
