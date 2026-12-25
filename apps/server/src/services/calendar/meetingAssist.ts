import {
  type AiGeneratedBy,
  type MeetingAgendaRequest,
  type MeetingMessageRequest,
  type MeetingQuickRequest,
  type MeetingQuickResult,
  type PeopleResult,
  type PersonHit,
} from '@relay/shared';
import type { AiService } from '../ai/aiService';
import { validZone, wallAt, zonedEpoch } from './zoned';

/** A person's request the AI helpers cannot take (no engine, nothing to read). */
export class AssistError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssistError';
  }
}

const DAY_MS = 86_400_000;
const EMAIL_LIKE_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const OPTIONS_MAX = 5;

const ymd = (w: { year: number; month: number; day: number }) =>
  `${w.year}-${String(w.month).padStart(2, '0')}-${String(w.day).padStart(2, '0')}`;

const fold = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

interface Deps {
  ai: AiService | undefined;
  people: (q: string) => Promise<PeopleResult>;
  now: number;
}

/**
 * Names from the sentence, matched against the people the user can invite. One clear match becomes an e-mail; none or
 * several are handed back for the form to ask about. An e-mail written out is kept as is.
 */
async function resolveGuests(
  written: string[],
  people: Deps['people'],
): Promise<Pick<MeetingQuickResult, 'guests' | 'unsure'>> {
  const guests: string[] = [];
  const unsure: MeetingQuickResult['unsure'] = [];
  for (const raw of written) {
    const name = raw.replace(/^@/, '').trim();
    if (!name) continue;
    if (EMAIL_LIKE_RE.test(name)) {
      guests.push(name.toLowerCase());
      continue;
    }
    let hits: PersonHit[] = [];
    try {
      hits = (await people(name)).people;
    } catch {
      // Search down: ask, with nothing to pick from.
    }
    const q = fold(name);
    const whole = hits.filter((h) => {
      const n = fold(h.name ?? '');
      return n === q || n.split(/\s+/).includes(q) || fold(h.email.split('@')[0]!) === q;
    });
    const pick = whole.length === 1 ? whole[0] : hits.length === 1 ? hits[0] : undefined;
    if (pick) guests.push(pick.email);
    else unsure.push({ name, options: (whole.length > 1 ? whole : hits).slice(0, OPTIONS_MAX) });
  }
  return { guests: [...new Set(guests)], unsure };
}

/** One sentence about a meeting → a draft for the Schedule form. Nothing is saved or sent. */
export async function quickMeeting(req: MeetingQuickRequest, d: Deps): Promise<MeetingQuickResult> {
  const tz = validZone(req.timeZone) ? req.timeZone : 'UTC';
  // Only addresses: no AI needed.
  const parts = req.text.split(/[\s,;]+/).filter(Boolean);
  if (parts.length > 0 && parts.every((p) => EMAIL_LIKE_RE.test(p))) {
    return {
      title: '',
      start: null,
      minutes: null,
      repeat: null,
      ...(await resolveGuests(parts, d.people)),
      conference: 'none',
      place: null,
      notes: null,
      note: null,
      generatedBy: null,
    };
  }
  if (!d.ai) throw new AssistError('No AI engine is set up. Fill in the form instead.');
  const today = wallAt(d.now, tz);
  const { output: o, generatedBy } = await d.ai.run('meeting-quick', {
    today: ymd(today),
    weekday: new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: tz }).format(d.now),
    timeZone: tz,
    text: req.text,
  });
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(o.date.trim());
  const at = /^(\d{1,2}):(\d{2})$/.exec(o.start.trim());
  let start: number | null = null;
  if (day || at) {
    const base = day
      ? { year: +day[1]!, month: +day[2]!, day: +day[3]! }
      : { year: today.year, month: today.month, day: today.day };
    start = zonedEpoch(
      { ...base, hour: at ? +at[1]! : 9, minute: at ? +at[2]! : 0, second: 0 },
      tz,
    );
    // A time alone that has passed today means tomorrow.
    if (!day && start < d.now) start += DAY_MS;
  }
  const weekdays = [...new Set(o.repeatWeekdays.filter((x) => x >= 0 && x <= 6))].sort();
  const until = /^\d{4}-\d{2}-\d{2}$/.test(o.until.trim())
    ? o.until.trim()
    : ymd(wallAt((start ?? d.now) + 16 * 7 * DAY_MS, tz));
  return {
    title: o.title.trim().slice(0, 300),
    start,
    minutes: o.minutes > 0 ? o.minutes : null,
    repeat: weekdays.length > 0 ? { weekdays, until } : null,
    ...(await resolveGuests(o.guests.slice(0, 20), d.people)),
    conference: o.conference,
    place: o.place.trim().slice(0, 200) || null,
    notes: o.notes.trim().slice(0, 2000) || null,
    note: o.note.trim() || null,
    generatedBy,
  };
}

/** A short agenda for the notes guests see. */
export async function meetingAgenda(
  req: MeetingAgendaRequest,
  d: Pick<Deps, 'ai'>,
): Promise<{ agenda: string; generatedBy: AiGeneratedBy }> {
  if (!d.ai) throw new AssistError('No AI engine is set up.');
  const { output, generatedBy } = await d.ai.run('meeting-agenda', {
    title: req.title,
    minutes: String(req.minutes),
    guests: req.guests.length > 0 ? req.guests.join(', ') : '(none yet)',
    notes: req.notes.trim(),
  });
  return { agenda: output.agenda.trim().slice(0, 2000), generatedBy };
}

/** Running late, can't make it, or move it: a message to copy or e-mail. */
export async function meetingMessage(
  req: MeetingMessageRequest,
  d: Pick<Deps, 'ai'>,
): Promise<{ subject: string; text: string; generatedBy: AiGeneratedBy }> {
  if (!d.ai) throw new AssistError('No AI engine is set up.');
  const tz = validZone(req.timeZone) ? req.timeZone : 'UTC';
  const fmt = (ms: number, o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...o }).format(ms);
  const when = `${fmt(req.start, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}–${fmt(req.end, { hour: '2-digit', minute: '2-digit' })} (${tz})`;
  const { output, generatedBy } = await d.ai.run('meeting-message', {
    kind: req.kind,
    title: req.title,
    when,
    minutes: String(req.minutes),
    extra: req.extra.trim(),
  });
  return {
    subject: output.subject.trim().slice(0, 200),
    text: output.text.trim().slice(0, 2000),
    generatedBy,
  };
}
