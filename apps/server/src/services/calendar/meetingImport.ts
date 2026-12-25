import {
  LocalMeetingInputSchema,
  safeExternalUrl,
  type LocalMeetingInput,
  type MeetingImportOutput,
  type MeetingImportRequest,
  type MeetingImportResult,
} from '@relay/shared';
import type { AiService } from '../ai/aiService';
import type { RawMeeting } from './googleCalendar';
import { sniffImage } from '../imageSniff';
import { IcsParseError, parseIcs } from './icsParse';
import { validZone, wallAt, zonedEpoch } from './zoned';

/**
 * Import: a schedule from somewhere else (a screenshot of an LMS or another calendar app, a pasted list, an `.ics`
 * file) -> drafts of meetings to add in Relay. Nothing is saved here; you check the drafts first.
 */

const DAY_MS = 86_400_000;
/** An `.ics` file is read this far ahead. */
const ICS_AHEAD_MS = 180 * DAY_MS;
/** A weekly class with no end date given repeats for a semester. */
const DEFAULT_WEEKS = 16;
const MAX_DRAFTS = 100;

export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportError';
  }
}

const ymd = (w: { year: number; month: number; day: number }) =>
  `${w.year}-${String(w.month).padStart(2, '0')}-${String(w.day).padStart(2, '0')}`;

/** Only drafts the schema accepts (a bad link or an empty title is dropped, not fixed). */
function keep(list: LocalMeetingInput[]): LocalMeetingInput[] {
  return list.flatMap((d) => {
    const p = LocalMeetingInputSchema.safeParse(d);
    return p.success ? [p.data] : [];
  });
}

/**
 * Occurrences of an `.ics` file -> drafts. Occurrences of one repeating event at the same wall-clock time become one
 * weekly draft (its weekdays, until its last date); everything else stays one-off.
 */
export function draftsFromIcs(meetings: RawMeeting[], tz: string): LocalMeetingInput[] {
  const groups = new Map<string, RawMeeting[]>();
  const out: LocalMeetingInput[] = [];
  const base = (m: RawMeeting): LocalMeetingInput => ({
    guests: [],
    conference: 'none',
    title: m.title,
    start: m.start,
    end: m.end,
    timeZone: tz,
    joinUrl: m.joinUrl,
    place: m.place,
    notes: null,
    repeat: null,
  });
  for (const m of meetings) {
    if (!m.seriesId) {
      out.push(base(m));
      continue;
    }
    const w = wallAt(m.start, tz);
    const k = `${m.seriesId}|${w.hour}:${w.minute}|${m.end - m.start}|${m.title}`;
    groups.set(k, [...(groups.get(k) ?? []), m]);
  }
  for (const list of groups.values()) {
    const first = list[0]!;
    if (list.length === 1) {
      out.push(base(first));
      continue;
    }
    const weekdays = [...new Set(list.map((m) => wallAt(m.start, tz).weekday))].sort();
    out.push({
      ...base(first),
      repeat: { weekdays, until: ymd(wallAt(list.at(-1)!.start, tz)) },
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** The AI's rows -> drafts in the person's zone. Rows with a date or time that does not parse are dropped. */
export function draftsFromAi(
  rows: MeetingImportOutput['meetings'],
  tz: string,
): LocalMeetingInput[] {
  const out: LocalMeetingInput[] = [];
  for (const r of rows) {
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(r.date.trim());
    const s = /^(\d{1,2}):(\d{2})$/.exec(r.start.trim());
    if (!d || !s) continue;
    const day = { year: +d[1]!, month: +d[2]!, day: +d[3]! };
    const start = zonedEpoch({ ...day, hour: +s[1]!, minute: +s[2]!, second: 0 }, tz);
    const e = /^(\d{1,2}):(\d{2})$/.exec(r.end.trim());
    let end = e ? zonedEpoch({ ...day, hour: +e[1]!, minute: +e[2]!, second: 0 }, tz) : NaN;
    if (!Number.isFinite(end) || end <= start) end = start + 60 * 60_000;
    const weekdays = [...new Set(r.repeatWeekdays.filter((x) => x >= 0 && x <= 6))].sort();
    const until = /^\d{4}-\d{2}-\d{2}$/.test(r.until.trim())
      ? r.until.trim()
      : ymd(wallAt(start + DEFAULT_WEEKS * 7 * DAY_MS, tz));
    out.push({
      guests: [],
      conference: 'none',
      title: r.title.trim().slice(0, 300),
      start,
      end,
      timeZone: tz,
      joinUrl: safeExternalUrl(r.joinUrl.trim()),
      place: r.place.trim().slice(0, 200) || null,
      notes: r.notes.trim().slice(0, 2000) || null,
      repeat: weekdays.length > 0 ? { weekdays, until } : null,
    });
  }
  return out;
}

export async function parseImport(
  req: MeetingImportRequest,
  d: { ai: AiService | undefined; now: number },
): Promise<MeetingImportResult> {
  const tz = validZone(req.timeZone) ? req.timeZone : 'UTC';
  if (req.ics) {
    let raw: RawMeeting[];
    try {
      raw = parseIcs(req.ics, {
        sourceId: 'import',
        from: d.now - DAY_MS,
        to: d.now + ICS_AHEAD_MS,
        fallbackZone: tz,
      });
    } catch (e) {
      if (e instanceof IcsParseError)
        throw new ImportError('That file is not a calendar (.ics) file.');
      throw e;
    }
    const drafts = keep(draftsFromIcs(raw, tz)).slice(0, MAX_DRAFTS);
    return {
      drafts,
      note: drafts.length === 0 ? 'No upcoming meetings in that file.' : null,
      generatedBy: null,
    };
  }
  if (!req.text.trim() && req.images.length === 0) {
    throw new ImportError('Add a screenshot or paste the schedule first.');
  }
  if (!d.ai) throw new ImportError('No AI engine is set up to read the schedule.');
  // The bytes must be the image they claim to be, and small enough for the model.
  const images = req.images.map((img) => {
    const bytes = Buffer.from(img.dataBase64, 'base64');
    if (bytes.length > 4_500_000) throw new ImportError('A screenshot is larger than 4.5 MB.');
    const type = sniffImage(bytes);
    if (!type) throw new ImportError('A file is not a PNG, JPEG, GIF or WebP image.');
    return { mediaType: type, dataBase64: img.dataBase64 };
  });
  const today = wallAt(d.now, tz);
  const { output, generatedBy } = await d.ai.run(
    'meeting-import',
    {
      today: ymd(today),
      weekday: new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: tz }).format(d.now),
      timeZone: tz,
      text: req.text.trim(),
    },
    { images },
  );
  const drafts = keep(draftsFromAi(output.meetings, tz)).slice(0, MAX_DRAFTS);
  return { drafts, note: output.note.trim() || null, generatedBy };
}
