import type { TFunction } from 'i18next';
import type { LocalMeetingInput } from '@relay/shared';

/** What an invitation describes. */
export type InviteMeeting = Pick<
  LocalMeetingInput,
  'title' | 'start' | 'end' | 'joinUrl' | 'place' | 'notes' | 'repeat' | 'guests'
>;

/** "Thu 12 Dec, 10:00–11:00", in the reader's language and zone. */
export function whenText(lang: string, start: number, end: number): string {
  const day = new Intl.DateTimeFormat(lang, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(start);
  const to = new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' }).format(end);
  return `${day}–${to}`;
}

/** Plain text to paste into a chat or an e-mail. */
export function inviteText(t: TFunction, lang: string, m: InviteMeeting): string {
  return [
    m.title,
    whenText(lang, m.start, m.end),
    m.repeat ? t('meetings.saved.inviteWeekly', { until: m.repeat.until }) : null,
    m.joinUrl ? t('meetings.saved.inviteJoin', { url: m.joinUrl }) : null,
    m.place ? t('meetings.saved.invitePlace', { place: m.place }) : null,
    m.notes ? `\n${m.notes}` : null,
  ]
    .filter((x): x is string => !!x)
    .join('\n');
}

const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const stamp = (at: number) =>
  new Date(at)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
/** RFC 5545 TEXT: backslash, semicolon, comma and line breaks escaped. */
const esc = (s: string) => s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, '\\n');
/** Lines longer than 75 octets continue on the next line after a space (RFC 5545 §3.1). */
function fold(line: string): string {
  const bytes = new TextEncoder();
  const out: string[] = [];
  let cur = '';
  for (const ch of line) {
    if (bytes.encode(cur + ch).length > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
    }
    cur += ch;
  }
  out.push(cur);
  return out.join('\r\n ');
}

/** One VEVENT in a VCALENDAR: opens in any calendar app, with the guests listed. */
export function icsText(m: InviteMeeting, uid: string, now = Date.now()): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Relay//Meetings//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(m.start)}`,
    `DTEND:${stamp(m.end)}`,
    `SUMMARY:${esc(m.title)}`,
    ...(m.repeat
      ? [
          `RRULE:FREQ=WEEKLY;BYDAY=${m.repeat.weekdays.map((d) => BYDAY[d]).join(',')};UNTIL=${m.repeat.until.replace(/-/g, '')}T235959Z`,
        ]
      : []),
    ...(m.place || m.joinUrl ? [`LOCATION:${esc(m.place ?? m.joinUrl ?? '')}`] : []),
    ...(m.joinUrl ? [`URL:${m.joinUrl}`] : []),
    ...(m.notes || m.joinUrl
      ? [`DESCRIPTION:${esc([m.notes, m.joinUrl].filter(Boolean).join('\n\n'))}`]
      : []),
    ...(m.guests ?? []).map((g) => `ATTENDEE;ROLE=REQ-PARTICIPANT;RSVP=TRUE:mailto:${g}`),
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

/** Saves `text` as `<name>.ics` through the browser's download. */
export function downloadIcs(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${
    name
      .replace(/[^\p{L}\p{N} _-]+/gu, '')
      .trim()
      .slice(0, 60) || 'meeting'
  }.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Every e-mail address in a pasted text (`a@x.com, Budi <b@y.com>; c@z.com`, a spreadsheet column). */
export function emailsIn(text: string): string[] {
  return [...text.matchAll(/[^\s<>,;:"'()[\]]+@[^\s<>,;:"'()[\]]+\.[^\s<>,;:"'()[\]]+/g)].map((m) =>
    m[0].toLowerCase(),
  );
}

export const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
