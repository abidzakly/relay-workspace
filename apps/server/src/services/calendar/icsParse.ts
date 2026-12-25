import ICAL from 'ical.js';
import { safeExternalUrl } from '@relay/shared';
import { validZone, zonedEpoch } from './zoned';
import { meetingLinkIn, modeOf, placeOf, providerOf, type RawMeeting } from './googleCalendar';

/**
 * iCalendar (RFC 5545) text -> meetings, for calendar feeds: Outlook's published calendar, an LMS export, a Google
 * secret address. Repeating events are expanded inside the range (RRULE, RDATE, EXDATE, moved or changed occurrences).
 * All-day, cancelled, free (`TRANSP:TRANSPARENT`) and zero-length events (an LMS deadline) are not meetings. Pure.
 */

/** Occurrences walked per repeating event at most: a daily event over years stops here. */
const MAX_STEPS = 2_000;
const MAX_MEETINGS = 2_000;

type Time = InstanceType<typeof ICAL.Time>;
type Event = InstanceType<typeof ICAL.Event>;
type Component = InstanceType<typeof ICAL.Component>;

export class IcsParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IcsParseError';
  }
}

/**
 * Epoch ms of an event time. A TZID with its VTIMEZONE in the file is resolved by ical.js; a bare IANA TZID (no
 * VTIMEZONE, common in exports) leaves the time floating, so it is placed in that zone here. A truly floating time is
 * read in `fallbackZone` (the server's zone).
 */
function epochOf(t: Time, tzid: string | undefined, fallbackZone: string): number {
  if (t.zone && t.zone.tzid !== 'floating') return t.toJSDate().getTime();
  if (tzid && validZone(tzid)) return zonedEpoch(t, tzid);
  return zonedEpoch(t, validZone(fallbackZone) ? fallbackZone : 'UTC');
}

const tzidOf = (comp: Component, prop: 'dtstart' | 'dtend'): string | undefined => {
  const v = comp.getFirstProperty(prop)?.getParameter('tzid');
  return typeof v === 'string' ? v : undefined;
};

const text = (comp: Component, name: string): string | undefined => {
  const v = comp.getFirstPropertyValue(name);
  return typeof v === 'string' && v ? v : undefined;
};

function toRaw(
  sourceId: string,
  item: Event,
  start: number,
  end: number,
  occurrenceKey: string,
  seriesId: string | null,
): RawMeeting | null {
  const comp = item.component;
  if (text(comp, 'status')?.toUpperCase() === 'CANCELLED') return null;
  if (text(comp, 'transp')?.toUpperCase() === 'TRANSPARENT') return null;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const location = text(comp, 'location');
  const description = text(comp, 'description');
  const joinUrl = meetingLinkIn(
    text(comp, 'x-microsoft-skypeteamsmeetingurl'),
    text(comp, 'x-google-conference'),
    location,
    description,
    text(comp, 'url'),
  );
  const place = placeOf(location);
  return {
    id: `${sourceId}|${item.uid ?? 'event'}|${occurrenceKey}`.slice(0, 600),
    sourceId,
    sourceKind: 'ics',
    title: (text(comp, 'summary') ?? '(No title)').slice(0, 300),
    start,
    end,
    joinUrl,
    mode: modeOf(joinUrl, place),
    place,
    provider: providerOf(joinUrl),
    guests: [],
    guestCount: 0,
    organizer: false,
    htmlLink: safeExternalUrl(text(comp, 'url')),
    calendarId: sourceId,
    seriesId: seriesId?.slice(0, 400) ?? null,
    response: 'none',
  };
}

export function parseIcs(
  ics: string,
  o: { sourceId: string; from: number; to: number; fallbackZone?: string },
): RawMeeting[] {
  const zone = o.fallbackZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  let root: Component;
  try {
    root = new ICAL.Component(ICAL.parse(ics));
  } catch {
    throw new IcsParseError('The link did not return a valid calendar (iCal) file.');
  }
  const vevents = root.getAllSubcomponents('vevent');
  // Changed occurrences (RECURRENCE-ID) belong to the event with the same UID.
  const masters = new Map<string, Event>();
  const exceptions: Event[] = [];
  for (const v of vevents) {
    let ev: Event;
    try {
      // `exceptions: []` stops ical.js relating every sibling exception (of any UID) itself; it is done below by UID.
      ev = new ICAL.Event(v, { strictExceptions: true, exceptions: [] });
    } catch {
      continue;
    }
    if (ev.isRecurrenceException()) exceptions.push(ev);
    else if (ev.uid) masters.set(ev.uid, ev);
    else masters.set(`noid-${masters.size}`, ev);
  }
  const orphans: Event[] = [];
  for (const ex of exceptions) {
    const m = masters.get(ex.uid);
    if (m?.isRecurring()) {
      try {
        m.relateException(ex);
        continue;
      } catch {
        /* fall through: shown on its own */
      }
    }
    orphans.push(ex);
  }

  const out: RawMeeting[] = [];
  const push = (m: RawMeeting | null) => {
    if (m && m.end > o.from && m.start < o.to && out.length < MAX_MEETINGS) out.push(m);
  };
  const single = (ev: Event, seriesId: string | null) => {
    if (ev.startDate.isDate) return;
    const comp = ev.component;
    const start = epochOf(ev.startDate, tzidOf(comp, 'dtstart'), zone);
    const end = epochOf(ev.endDate, tzidOf(comp, 'dtend') ?? tzidOf(comp, 'dtstart'), zone);
    push(toRaw(o.sourceId, ev, start, end, String(start), seriesId));
  };

  for (const ev of masters.values()) {
    if (!ev.isRecurring()) {
      single(ev, null);
      continue;
    }
    if (ev.startDate.isDate) continue;
    const it = ev.iterator();
    const startTz = tzidOf(ev.component, 'dtstart');
    for (let step = 0; step < MAX_STEPS; step++) {
      const next = it.next();
      if (!next) break;
      const occAt = epochOf(next, startTz, zone);
      // Occurrences come in order: past the range (plus a day for a moved one) there is nothing more to see.
      if (occAt >= o.to + 86_400_000) break;
      const d = ev.getOccurrenceDetails(next);
      const comp = d.item.component;
      const start = epochOf(d.startDate, tzidOf(comp, 'dtstart') ?? startTz, zone);
      const end = epochOf(
        d.endDate,
        tzidOf(comp, 'dtend') ?? tzidOf(comp, 'dtstart') ?? startTz,
        zone,
      );
      push(toRaw(o.sourceId, d.item, start, end, String(occAt), ev.uid ?? null));
    }
  }
  for (const ex of orphans) single(ex, ex.uid ?? null);
  return out.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
}
