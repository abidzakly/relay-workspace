const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/**
 * "3 days ago" / "3 hari lalu" in the UI language. Largest unit only, like `formatAgo` (which is English-only).
 * `now` comes from `useNow`, so the text keeps up on a long-lived tab.
 */
export function formatAgoIn(lang: string, at: number, now: number): string {
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
  const ms = Math.max(0, now - at);
  if (ms < MIN) return rtf.format(0, 'second');
  if (ms < HOUR) return rtf.format(-Math.floor(ms / MIN), 'minute');
  if (ms < DAY) return rtf.format(-Math.floor(ms / HOUR), 'hour');
  if (ms < 30 * DAY) return rtf.format(-Math.floor(ms / DAY), 'day');
  if (ms < 365 * DAY) return rtf.format(-Math.floor(ms / (30 * DAY)), 'month');
  return rtf.format(-Math.floor(ms / (365 * DAY)), 'year');
}

/** Full local date and time to the minute: "1 Dec 2026, 14:05". */
export function formatDateTimeIn(lang: string, at: number): string {
  return new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }).format(at);
}
