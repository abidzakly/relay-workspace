/** Wall-clock times in an IANA time zone, with `Intl` only (no zone database of our own). Pure. */

export function validZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export interface Wall {
  year: number;
  /** 1-12. */
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** The wall clock in `tz` at `utcMs`. */
export function wallAt(utcMs: number, tz: string): Wall & { weekday: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(utcMs);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const w = {
    year: n('year'),
    month: n('month'),
    day: n('day'),
    hour: n('hour'),
    minute: n('minute'),
    second: n('second'),
  };
  return { ...w, weekday: new Date(Date.UTC(w.year, w.month - 1, w.day)).getUTCDay() };
}

/** Offset of `tz` from UTC at `utcMs`, in ms. */
function zoneOffset(utcMs: number, tz: string): number {
  const w = wallAt(utcMs, tz);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second) - utcMs;
}

/** A wall-clock time in `tz` -> epoch ms (two passes settle a DST edge). */
export function zonedEpoch(w: Wall, tz: string): number {
  const wall = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  const first = wall - zoneOffset(wall, tz);
  return wall - zoneOffset(first, tz);
}
