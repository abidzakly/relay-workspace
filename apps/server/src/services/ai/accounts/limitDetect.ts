/**
 * Tells a spent plan limit apart from any other failure, from the text an agent CLI or API printed, and reads when the
 * limit lifts when the text says so. Every CLI words it its own way:
 *  - Claude Code: "You've hit your limit · resets 3pm (Asia/Jakarta)", "5-hour limit reached ∙ resets 9:30pm".
 *  - Codex: "You've hit your usage limit. … try again at 3:04 PM." / `usage_limit_reached`, "try again in 2 days 4 hours".
 *  - Cursor: "You've hit your usage limit", "free requests".
 *  - Antigravity (Gemini): `RESOURCE_EXHAUSTED`, "quota exceeded", "429".
 *  - The API: `RateLimitError` → "rate limited".
 */

const LIMIT_RE =
  /hit your (?:usage |weekly |session |opus |5[- ]hour )?limit|usage[ _]limit|limit (?:reached|exceeded)|rate[ _-]?limit|quota(?: exceeded| exhausted|_exceeded)?|resource[_ ]exhausted|too many requests|\b429\b|out of (?:credits|requests|usage)|exceeded your (?:current )?(?:quota|plan|usage)|free requests|requires more credits|credit balance is too low|plan limit/i;

/** Not a limit even though it says "limit": context length, file size, timeouts. */
const NOT_LIMIT_RE =
  /context (?:window|length)|token limit for (?:the )?input|max(?:imum)? tokens|file size|timed? ?out/i;

export interface LimitHit {
  /** Epoch ms the limit lifts, when the text says. */
  resetsAt?: number;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "3pm", "3:30 pm", "15:00", "9:30PM" → [hours, minutes], or null. */
function clock(text: string): [number, number] | null {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/i.exec(text.trim());
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  const ap = m[3]?.toLowerCase().replace(/\./g, '');
  if (!ap && !m[2]) return null; // a bare number is not a time
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return [h, min];
}

/** The next time the clock shows h:m (today, or tomorrow when that has passed). */
function nextClock([h, m]: [number, number], now: number): number {
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

const UNIT_MS: Record<string, number> = {
  s: 1000,
  sec: 1000,
  second: 1000,
  m: 60_000,
  min: 60_000,
  minute: 60_000,
  h: 3_600_000,
  hr: 3_600_000,
  hour: 3_600_000,
  d: 86_400_000,
  day: 86_400_000,
};

/** "in 2 hours 5 minutes", "in 3d 4h", "in 37 min" → ms, or null. */
function relative(text: string): number | null {
  const m =
    /\bin\s+((?:\d+\s*(?:seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d)\b[\s,and]*)+)/i.exec(
      text,
    );
  if (!m) return null;
  let total = 0;
  for (const p of m[1]!.matchAll(/(\d+)\s*([a-z]+)/gi)) {
    const unit = p[2]!.toLowerCase().replace(/s$/, '');
    const ms = UNIT_MS[unit] ?? UNIT_MS[unit.slice(0, 1)];
    if (ms) total += Number(p[1]) * ms;
  }
  return total > 0 ? total : null;
}

/** When the limit lifts, read from the message; undefined when it does not say. Exported for tests. */
export function parseResetAt(text: string, now = Date.now()): number | undefined {
  // An ISO time anywhere in the text.
  const iso =
    /\b(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)\b/.exec(text);
  if (iso) {
    const t = Date.parse(iso[1]!);
    if (Number.isFinite(t) && t > now) return t;
  }
  // Epoch seconds as `resets_at: 1765400000`.
  const epoch = /resets?_?at["':\s]+(\d{10})\b/i.exec(text);
  if (epoch) return Number(epoch[1]) * 1000;
  const rel = relative(text);
  if (rel !== null) return now + rel;
  // "resets Dec 13, 9am" / "try again on Dec 13 at 9:00 AM".
  const dated =
    /(?:resets?|again|until|after)\s+(?:on\s+)?([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(?:at\s+)?(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i.exec(
      text,
    );
  if (dated) {
    const mon = MONTHS.indexOf(dated[1]!.toLowerCase());
    const c = clock(dated[3]!) ?? [0, 0];
    if (mon >= 0) {
      const d = new Date(now);
      d.setMonth(mon, Number(dated[2]));
      d.setHours(c[0], c[1], 0, 0);
      if (d.getTime() < now - 86_400_000) d.setFullYear(d.getFullYear() + 1);
      if (d.getTime() > now) return d.getTime();
    }
  }
  // "resets 3pm", "try again at 3:04 PM", "until 15:00".
  const at =
    /(?:resets?|again|until|after)\s+(?:at\s+)?(\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?)/i.exec(
      text,
    );
  if (at) {
    const c = clock(at[1]!);
    if (c) return nextClock(c, now);
  }
  return undefined;
}

/** A spent limit, with its reset when the text names one; null for any other failure. */
export function classifyLimit(text: string | undefined, now = Date.now()): LimitHit | null {
  if (!text || !LIMIT_RE.test(text) || NOT_LIMIT_RE.test(text)) return null;
  const resetsAt = parseResetAt(text, now);
  return resetsAt ? { resetsAt } : {};
}

// ───────────────────────────── simulation (manual checks only) ─────────────────────────────

/**
 * `RELAY_SIMULATE_LIMIT=claude:default@2,codex:work` makes the first call on each listed account fail with a spent
 * limit that lifts after the given minutes (default 3). Only for trying the failover by hand; unset in normal runs.
 */
const simulated = new Set<string>();

export function simulatedLimit(accountId: string, now = Date.now()): string | null {
  const spec = process.env.RELAY_SIMULATE_LIMIT?.trim();
  if (!spec || simulated.has(accountId)) return null;
  for (const part of spec.split(',')) {
    const [id, minutes] = part.trim().split('@');
    if (id !== accountId) continue;
    simulated.add(accountId);
    const at = new Date(now + Number(minutes || 3) * 60_000).toISOString();
    return `You've hit your limit (simulated) · resets ${at}`;
  }
  return null;
}
