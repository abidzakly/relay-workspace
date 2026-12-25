import { randomBytes } from 'node:crypto';
import {
  LOCAL_MEETINGS_MAX,
  LOCAL_SOURCE_ID,
  LocalMeetingSchema,
  type LocalMeeting,
  type LocalMeetingInput,
} from '@relay/shared';
import type { ConfigStore } from '../../config/store';
import { modeOf, placeOf, providerOf, type RawMeeting } from './googleCalendar';
import { validZone, wallAt, zonedEpoch } from './zoned';

/**
 * Meetings added in Relay (by hand or by an import): a class schedule, a call someone sent in a chat. Kept in
 * `state.calendar.local`; a weekly repeat is expanded into occurrences inside the read range, at the same wall-clock
 * time in the zone it was made in. They join the Meetings page, the alert and the pushes like any other meeting.
 */

const KEY = 'calendar.local';
const DAY_MS = 86_400_000;
/** Days walked per repeating meeting at most (a year and a bit). */
const MAX_DAYS = 400;
/** A one-off meeting this long over is dropped on the next write. */
const KEEP_PAST_MS = 30 * DAY_MS;

export class LocalMeetingError extends Error {
  constructor(
    message: string,
    readonly status = 422,
  ) {
    super(message);
    this.name = 'LocalMeetingError';
  }
}

const occurrenceId = (id: string, start: number) => `${LOCAL_SOURCE_ID}|${id}|${start}`;

/** `local|<id>|<start>` -> the meeting id, or null. */
export function localIdOf(meetingId: string): string | null {
  const m = /^local\|([0-9a-f]{16})\|\d+$/.exec(meetingId);
  return m ? m[1]! : null;
}

export class LocalMeetings {
  constructor(
    private readonly d: {
      config: Pick<ConfigStore, 'getState' | 'setState'>;
      now: () => number;
      onChange: () => void;
    },
  ) {}

  list(): LocalMeeting[] {
    const raw = this.d.config.getState<unknown[]>(KEY);
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((r) => {
      const p = LocalMeetingSchema.safeParse(r);
      return p.success ? [p.data] : [];
    });
  }

  private save(list: LocalMeeting[]): void {
    const t = this.d.now();
    const kept = list.filter((m) => {
      const last = m.repeat ? Date.parse(`${m.repeat.until}T23:59:59Z`) + DAY_MS : m.end;
      return last > t - KEEP_PAST_MS;
    });
    this.d.config.setState(KEY, kept);
    this.d.onChange();
  }

  private clean(input: LocalMeetingInput) {
    if (!validZone(input.timeZone)) throw new LocalMeetingError('Unknown time zone.');
    if (input.repeat) {
      const startDay = wallAt(input.start, input.timeZone);
      const first = `${startDay.year}-${String(startDay.month).padStart(2, '0')}-${String(startDay.day).padStart(2, '0')}`;
      if (input.repeat.until < first)
        throw new LocalMeetingError('The repeat ends before the first meeting.');
    }
    return {
      title: input.title,
      start: input.start,
      end: input.end,
      timeZone: input.timeZone,
      joinUrl: input.joinUrl || null,
      place: input.place || null,
      notes: input.notes || null,
      guests: [...new Set(input.guests ?? [])],
      repeat: input.repeat
        ? { weekdays: [...new Set(input.repeat.weekdays)].sort(), until: input.repeat.until }
        : null,
    };
  }

  create(input: LocalMeetingInput): LocalMeeting {
    const list = this.list();
    if (list.length >= LOCAL_MEETINGS_MAX) {
      throw new LocalMeetingError(`At most ${LOCAL_MEETINGS_MAX} meetings can be added in Relay.`);
    }
    const m: LocalMeeting = {
      id: randomBytes(8).toString('hex'),
      ...this.clean(input),
      skip: [],
      createdAt: this.d.now(),
    };
    this.save([...list, m]);
    return m;
  }

  /** Adds several at once (an import). All or none: past the limit nothing is saved. */
  createMany(inputs: LocalMeetingInput[]): LocalMeeting[] {
    const list = this.list();
    if (list.length + inputs.length > LOCAL_MEETINGS_MAX) {
      throw new LocalMeetingError(`At most ${LOCAL_MEETINGS_MAX} meetings can be added in Relay.`);
    }
    const t = this.d.now();
    const made = inputs.map((input) => ({
      id: randomBytes(8).toString('hex'),
      ...this.clean(input),
      skip: [],
      createdAt: t,
    }));
    this.save([...list, ...made]);
    return made;
  }

  update(id: string, input: LocalMeetingInput): LocalMeeting {
    const list = this.list();
    const i = list.findIndex((m) => m.id === id);
    if (i < 0) throw new LocalMeetingError('That meeting is gone.', 404);
    const before = list[i]!;
    const next: LocalMeeting = {
      ...before,
      ...this.clean(input),
      // A new time or a new pattern makes the removed occurrences meaningless.
      skip:
        before.start === input.start &&
        JSON.stringify(before.repeat) === JSON.stringify(input.repeat)
          ? before.skip
          : [],
    };
    list[i] = next;
    this.save(list);
    return next;
  }

  /** Removes a meeting, or with `occurrence` only that one occurrence of a repeating meeting. */
  remove(id: string, occurrence?: number): void {
    const list = this.list();
    const m = list.find((x) => x.id === id);
    if (!m) return;
    if (occurrence !== undefined && m.repeat) {
      m.skip = [...new Set([...m.skip, occurrence])].slice(-200);
      this.save(list);
      return;
    }
    this.save(list.filter((x) => x.id !== id));
  }

  /** Occurrences inside `[from, to)`, as meetings. */
  meetings(range: { from: number; to: number }): RawMeeting[] {
    return this.list().flatMap((m) => occurrences(m, range));
  }
}

function toRaw(m: LocalMeeting, start: number, end: number): RawMeeting {
  const place = placeOf(m.place);
  return {
    id: occurrenceId(m.id, start),
    sourceId: LOCAL_SOURCE_ID,
    sourceKind: 'local',
    title: m.title,
    start,
    end,
    joinUrl: m.joinUrl,
    mode: modeOf(m.joinUrl, place),
    place,
    provider: providerOf(m.joinUrl),
    guests: (m.guests ?? []).map((email) => ({ email, name: null, response: 'none' as const })),
    guestCount: m.guests?.length ?? 0,
    organizer: true,
    htmlLink: null,
    calendarId: LOCAL_SOURCE_ID,
    seriesId: m.repeat ? m.id : null,
    response: 'none',
  };
}

/** The meeting's occurrences that overlap `[from, to)`. Pure. */
export function occurrences(m: LocalMeeting, range: { from: number; to: number }): RawMeeting[] {
  const length = m.end - m.start;
  if (!m.repeat) {
    return m.end > range.from && m.start < range.to ? [toRaw(m, m.start, m.end)] : [];
  }
  const tz = validZone(m.timeZone) ? m.timeZone : 'UTC';
  const first = wallAt(m.start, tz);
  const days = new Set(m.repeat.weekdays);
  const skip = new Set(m.skip);
  const out: RawMeeting[] = [];
  const day = new Date(Date.UTC(first.year, first.month - 1, first.day));
  // Skip ahead to a day before the range: a series that began long ago is not walked from its start.
  const ahead = Math.floor((range.from - DAY_MS - day.getTime()) / DAY_MS);
  if (ahead > 0) day.setUTCDate(day.getUTCDate() + ahead);
  for (let i = 0; i < MAX_DAYS; i++) {
    const date = day.toISOString().slice(0, 10);
    if (date > m.repeat.until) break;
    if (days.has(day.getUTCDay())) {
      const start = zonedEpoch(
        {
          year: day.getUTCFullYear(),
          month: day.getUTCMonth() + 1,
          day: day.getUTCDate(),
          hour: first.hour,
          minute: first.minute,
          second: 0,
        },
        tz,
      );
      if (start >= range.to) break;
      if (start + length > range.from && !skip.has(start))
        out.push(toRaw(m, start, start + length));
    }
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return out;
}
