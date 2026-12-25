import { z } from 'zod';
import { AiGeneratedBySchema, type AiGeneratedBy } from './ai';
import { EpochMsSchema } from './common';

/**
 * Google Calendar (read-only). Relay reads your meetings so a floating alert can stay on screen while one is under way
 * and you have not joined or dismissed it. The OAuth client is your own (Google Cloud, type "Desktop app"); its secret
 * and the refresh token are encrypted at rest and never returned by the API.
 */

/** Up to a month ahead. */
export const CALENDAR_MAX_LOOK_AHEAD_DAYS = 31;

/**
 * Calendar ids are e-mail-like (`primary`, `you@company.com`, `…@group.calendar.google.com`). Google's public holiday
 * calendars carry a `#` (`en.indonesian#holiday@group.v.calendar.google.com`): it is allowed, and the id is encoded
 * before it goes into a URL.
 */
export const CalendarIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .regex(/^[^\s/?]+$/, 'not a calendar id');

/** Google's public holiday calendars (`<locale>.<region>#holiday@group.v.calendar.google.com`). */
export const isHolidayCalendar = (calendarId: string) =>
  calendarId.endsWith('#holiday@group.v.calendar.google.com');

/**
 * One day of a public holiday, from a holiday calendar. All-day, so never a meeting: it is shown on the Meetings page
 * as a holiday strip and never alerts. `date` is the calendar date (`YYYY-MM-DD`), with no time zone.
 */
export const HolidaySchema = z.object({
  /** `<calendarId>|<eventId>|<date>`. */
  id: z.string().min(1).max(700),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  title: z.string(),
  calendarId: z.string(),
});
export type Holiday = z.infer<typeof HolidaySchema>;

/**
 * How much a meeting asks for attention. `key`: never fades, gets a beam on the Horizon, an earlier alert and a
 * day-before reminder. `quiet`: dimmed (optional meetings, office hours). Set by a title rule or by hand.
 */
export const MEETING_PRIORITIES = ['key', 'normal', 'quiet'] as const;
export const MeetingPrioritySchema = z.enum(MEETING_PRIORITIES);
export type MeetingPriority = z.infer<typeof MeetingPrioritySchema>;

/** A title rule: a meeting whose title contains `match` (any case) gets `level`. The first matching rule wins. */
export const PriorityRuleSchema = z.object({
  match: z.string().trim().min(1).max(80),
  level: z.enum(['key', 'quiet']),
});
export type PriorityRule = z.infer<typeof PriorityRuleSchema>;

export const DEFAULT_PRIORITY_RULES: PriorityRule[] = [
  { match: 'Monthly', level: 'key' },
  { match: 'Sprint Review', level: 'key' },
  { match: 'Backlog', level: 'key' },
  { match: 'UAT', level: 'key' },
];

/** Non-secret settings (`state.calendar.config`). */
export const CalendarConfigSchema = z.object({
  /** OAuth client id of a Google Cloud "Desktop app" client. */
  clientId: z.string().trim().max(255).default(''),
  calendarIds: z.array(CalendarIdSchema).min(1).max(10).default(['primary']),
  /** How early the alert shows "starting soon", in seconds. 0 = only once the meeting has started. */
  leadSeconds: z.int().min(0).max(900).default(60),
  /** How far ahead Relay reads, in days: the Meetings page lists this range. 1 = the next 24 hours. */
  lookAheadDays: z.int().min(1).max(CALENDAR_MAX_LOOK_AHEAD_DAYS).default(1),
  priorityRules: z
    .array(PriorityRuleSchema)
    .max(30)
    .default(() => DEFAULT_PRIORITY_RULES.map((r) => ({ ...r }))),
  /** How early the alert shows a Key meeting, in seconds (normal meetings use `leadSeconds`). */
  keyLeadSeconds: z.int().min(0).max(3600).default(600),
});
export type CalendarConfig = z.infer<typeof CalendarConfigSchema>;

/** `PUT /api/calendar/config`. `clientSecret`: `undefined` keeps it, `null` clears it, a string replaces it. */
export const CalendarConfigUpdateSchema = CalendarConfigSchema.extend({
  clientSecret: z.string().trim().min(1).max(255).nullable().optional(),
});
export type CalendarConfigUpdate = z.infer<typeof CalendarConfigUpdateSchema>;

export const CalendarStatusSchema = z.object({
  config: CalendarConfigSchema,
  clientSecretSet: z.boolean(),
  connected: z.boolean(),
  /** The Google account the refresh token belongs to, when known. */
  accountEmail: z.string().nullable(),
  /** Last successful read of the calendar(s). */
  lastSyncAt: EpochMsSchema.nullable(),
  /** Last read error, worded for a person (never a token or response body). */
  lastError: z.string().nullable(),
  /** The redirect address Google sends you back to (shown so it can be checked against the client). */
  redirectUri: z.string(),
  /**
   * Which sign-in the calendar reads with: `relay` = the shared "Connect with Google" (client from .env), `own` = an
   * OAuth client pasted in Advanced. Null when not connected.
   */
  via: z.enum(['relay', 'own']).nullable(),
});
export type CalendarStatus = z.infer<typeof CalendarStatusSchema>;

export const MEETING_RESPONSES = ['accepted', 'tentative', 'needsAction', 'none'] as const;

/**
 * What happened, as you tell Relay (local only, never written to Google): `joined` = you are in the call, `here` = you
 * are in the room, `ended` = the meeting is over already (it ended early or did not happen). Any of them takes the
 * meeting off the floating alert; `ended` also makes it count as over.
 */
export const MEETING_PRESENCE = ['joined', 'here', 'ended'] as const;
export const MeetingPresenceSchema = z.enum(MEETING_PRESENCE);
export type MeetingPresence = z.infer<typeof MeetingPresenceSchema>;

/**
 * Where a meeting happens: `online` (a call link), `onsite` (a place, no link), `hybrid` (both), `unknown` (neither:
 * the invitation does not say).
 */
export const MEETING_MODES = ['online', 'onsite', 'hybrid', 'unknown'] as const;
export const MeetingModeSchema = z.enum(MEETING_MODES);
export type MeetingMode = z.infer<typeof MeetingModeSchema>;

/** The call service behind `joinUrl`. */
export const MeetingProviderSchema = z.enum(['meet', 'zoom', 'teams', 'other']);
export type MeetingProvider = z.infer<typeof MeetingProviderSchema>;

/**
 * Where meetings come from. `google`: the connected Google account. `ics`: a calendar feed (an iCal link: Outlook's
 * published calendar, an LMS export, a Google secret address). `microsoft` and `local` are reserved for an Outlook
 * sign-in and meetings added in Relay.
 */
export const CALENDAR_SOURCE_KINDS = ['google', 'microsoft', 'ics', 'local'] as const;
export const CalendarSourceKindSchema = z.enum(CALENDAR_SOURCE_KINDS);
export type CalendarSourceKind = z.infer<typeof CalendarSourceKindSchema>;

/** One source on the Meetings page. */
export const CalendarSourceSchema = z.object({
  /** `google`, or `ics:<feedId>`. */
  id: z.string().min(1).max(120),
  kind: CalendarSourceKindSchema,
  /** The name you gave it (a feed), or null for the Google account (the page names it). */
  label: z.string().nullable(),
  /** The account or host behind it: the Google e-mail, the feed's host name. Never a secret link. */
  account: z.string().nullable(),
  /** `#rrggbb`, when one was picked. */
  color: z.string().nullable(),
  /** Relay can add meetings to it. */
  writable: z.boolean(),
});
export type CalendarSource = z.infer<typeof CalendarSourceSchema>;

export const GUEST_RESPONSES = [
  'accepted',
  'tentative',
  'declined',
  'needsAction',
  'none',
] as const;

/** Someone invited to a meeting, as the calendar reports them (yourself left out). */
export const GuestSchema = z.object({
  email: z.string(),
  name: z.string().nullable(),
  response: z.enum(GUEST_RESPONSES),
});
export type Guest = z.infer<typeof GuestSchema>;

/** The most guests kept per meeting read from a calendar (a company all-hands lists hundreds). */
export const MEETING_GUESTS_MAX = 50;
/** The most guests one meeting saved from Relay invites. */
export const INVITE_MAX = 100;

export const MeetingSchema = z.object({
  /** `<calendarId>|<eventId>`: unique across calendars, stable across polls. */
  id: z.string().min(1).max(600),
  /** The `CalendarSource` it came from. */
  sourceId: z.string(),
  sourceKind: CalendarSourceKindSchema,
  title: z.string(),
  start: EpochMsSchema,
  end: EpochMsSchema,
  /** Google Meet / Zoom / Teams link when the event has one. */
  joinUrl: z.string().nullable(),
  /** The event in Google Calendar. */
  htmlLink: z.string().nullable(),
  calendarId: z.string(),
  /** Google's `recurringEventId`: every occurrence of a repeating meeting shares it. */
  seriesId: z.string().nullable(),
  response: z.enum(MEETING_RESPONSES),
  priority: MeetingPrioritySchema,
  /** Why it has that priority, for a person: `Marked by you`, `Title contains “UAT”`. Null for plain normal. */
  priorityReason: z.string().nullable(),
  /** Where the priority came from: a hand-set mark (one meeting / every occurrence), a title rule, or nothing. */
  prioritySource: z.enum(['one', 'series', 'rule', 'none']),
  /** Dismissed here (or joined from the alert): the alert no longer shows it. */
  dismissed: z.boolean(),
  /** What you marked: joined, in the room, or ended. Null = nothing yet. */
  presence: z.object({ status: MeetingPresenceSchema, at: EpochMsSchema }).nullable(),
  mode: MeetingModeSchema,
  /** The room or address from the invitation's location (links stripped). Null when there is none. */
  place: z.string().nullable(),
  provider: MeetingProviderSchema.nullable(),
  /** Who else is invited (up to {@link MEETING_GUESTS_MAX}). Empty when the calendar does not say. */
  guests: z.array(GuestSchema),
  /** How many were invited in all, when more than `guests` holds. */
  guestCount: z.int().nonnegative(),
  /** You organise it (you made it, or it is yours in Relay): only then can it be changed. */
  organizer: z.boolean(),
  /** Relay can change or cancel it: you organise it and its account lets Relay save. */
  editable: z.boolean(),
});
export type Meeting = z.infer<typeof MeetingSchema>;

export const MeetingListSchema = z.object({
  meetings: z.array(MeetingSchema),
  /** Meetings that ended in the last hours, latest first: still open for a follow-up. */
  ended: z.array(MeetingSchema),
  /** Google Calendar is connected. */
  connected: z.boolean(),
  /** Every source that is on (Google when connected, each enabled feed). Empty = nothing to read. */
  sources: z.array(CalendarSourceSchema),
  /** Where a new meeting can be saved: Relay itself (always first), then each writable account. */
  targets: z.array(CalendarSourceSchema),
  /**
   * Can Relay send invitations? `ready`: an account in `targets` does. `allow`: the main Google sign-in can, after one
   * more permission (`calendarWrite`). `connect`: no account yet (Settings → Calendar).
   */
  inviteSetup: z.enum(['ready', 'allow', 'connect']),
  leadSeconds: z.int().nonnegative(),
  /** The range read ahead, in days (`CalendarConfig.lookAheadDays`). */
  lookAheadDays: z.int().positive(),
  keyLeadSeconds: z.int().nonnegative(),
  /** Public holidays from today to the end of the range (holiday calendars only), by date. */
  holidays: z.array(HolidaySchema).default([]),
  /** Server clock when the list was made: the browser corrects its own clock drift with it. */
  now: EpochMsSchema,
});
export type MeetingList = z.infer<typeof MeetingListSchema>;

/** Where a meeting stands at `now`. `soon` = inside the lead time before it starts. */
export type MeetingPhase = 'later' | 'soon' | 'live' | 'over';

export function meetingPhase(
  m: Pick<Meeting, 'start' | 'end'>,
  now: number,
  leadSeconds: number,
): MeetingPhase {
  if (now >= m.end) return 'over';
  if (now >= m.start) return 'live';
  if (now >= m.start - leadSeconds * 1000) return 'soon';
  return 'later';
}

/** Like `meetingPhase`, but a meeting you marked as ended counts as over at once. */
export function effectivePhase(
  m: Pick<Meeting, 'start' | 'end' | 'presence'>,
  now: number,
  leadSeconds: number,
): MeetingPhase {
  if (m.presence?.status === 'ended') return 'over';
  return meetingPhase(m, now, leadSeconds);
}

/**
 * Only `https:` links leave Relay. Event links come from whoever wrote the invitation, so anything else (a
 * `javascript:` URL in a location field, say) is dropped.
 */
export function safeExternalUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/** The alert lead for one meeting: Key meetings show earlier. */
export function meetingLead(
  m: Pick<Meeting, 'priority'>,
  list: Pick<MeetingList, 'leadSeconds' | 'keyLeadSeconds'>,
): number {
  return m.priority === 'key' ? Math.max(list.leadSeconds, list.keyLeadSeconds) : list.leadSeconds;
}

/** Hand-set priorities (`state.calendar.marks`). `one:<meetingId>` or `series:<calendarId>|<seriesId>`. */
export type PriorityMarks = Record<string, MeetingPriority>;
export const PriorityMarksSchema = z.record(z.string().min(1).max(700), MeetingPrioritySchema);

export const markKeyOne = (meetingId: string) => `one:${meetingId}`;
export const markKeySeries = (calendarId: string, seriesId: string) =>
  `series:${calendarId}|${seriesId}`;

export function matchPriority(title: string, rules: readonly PriorityRule[]): PriorityRule | null {
  const t = title.toLowerCase();
  return rules.find((r) => t.includes(r.match.toLowerCase())) ?? null;
}

/** One-off mark, then series mark, then the first title rule, then normal. Pure. */
export function resolvePriority(
  m: Pick<Meeting, 'id' | 'title' | 'calendarId' | 'seriesId'>,
  rules: readonly PriorityRule[],
  marks: PriorityMarks,
): Pick<Meeting, 'priority' | 'priorityReason' | 'prioritySource'> {
  const one = marks[markKeyOne(m.id)];
  if (one)
    return { priority: one, priorityReason: 'Marked by you (this meeting)', prioritySource: 'one' };
  const series = m.seriesId ? marks[markKeySeries(m.calendarId, m.seriesId)] : undefined;
  if (series)
    return {
      priority: series,
      priorityReason: 'Marked by you (every occurrence)',
      prioritySource: 'series',
    };
  const rule = matchPriority(m.title, rules);
  if (rule)
    return {
      priority: rule.level,
      priorityReason: `Title contains “${rule.match}”`,
      prioritySource: 'rule',
    };
  return { priority: 'normal', priorityReason: null, prioritySource: 'none' };
}

/** `POST /api/calendar/meetings/priority`. `level: null` drops the mark: the rules decide again. */
export const MeetingPriorityBodySchema = z.object({
  id: z.string().min(1).max(600),
  calendarId: z.string().min(1).max(255),
  seriesId: z.string().min(1).max(400).nullable(),
  scope: z.enum(['one', 'series']),
  level: MeetingPrioritySchema.nullable(),
});
export type MeetingPriorityBody = z.infer<typeof MeetingPriorityBodySchema>;

/** `POST /api/calendar/meetings/presence`. `status: null` clears the mark. */
export const MeetingPresenceBodySchema = z.object({
  id: z.string().min(1).max(600),
  status: MeetingPresenceSchema.nullable(),
});
export type MeetingPresenceBody = z.infer<typeof MeetingPresenceBodySchema>;

/** One calendar of the signed-in Google account, for the Calendars checklist. */
export const CalendarOptionSchema = z.object({
  id: z.string(),
  summary: z.string(),
  primary: z.boolean(),
  /** Google's background colour for it (`#rrggbb`), when it has one. */
  color: z.string().nullable(),
  /** `owner`, `writer`, `reader` or `freeBusyReader`. */
  accessRole: z.string(),
});
export type CalendarOption = z.infer<typeof CalendarOptionSchema>;

/** `needsConsent`: the sign-in predates the calendar-list permission; connect Calendar once more to add it. */
export type CalendarListResult = { calendars: CalendarOption[]; needsConsent: boolean };

/** Calendar feeds kept at most. */
export const CALENDAR_MAX_FEEDS = 10;

const FeedColorSchema = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i, 'not a colour')
  .nullable();

/**
 * A calendar feed (an iCal link), as the API shows it. The link itself is a secret (a published calendar link opens
 * the calendar to anyone who has it): it is kept encrypted and never returned, only its host name.
 */
export const CalendarFeedSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** The link's host name (`outlook.office365.com`), so you can tell feeds apart. */
  host: z.string(),
  color: FeedColorSchema,
  enabled: z.boolean(),
  lastSyncAt: EpochMsSchema.nullable(),
  /** Last read error, worded for a person (never the link). */
  lastError: z.string().nullable(),
  /** Meetings read from it in the current range. */
  meetingCount: z.int().nonnegative(),
});
export type CalendarFeed = z.infer<typeof CalendarFeedSchema>;

/** An iCal link: `https://` or `webcal://` (read over https). */
export const CalendarFeedUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .regex(/^(?:https|webcal):\/\/\S+$/i, 'an https:// or webcal:// link');

/** `POST /api/calendar/feeds`. */
export const CalendarFeedCreateSchema = z.object({
  label: z.string().trim().min(1).max(60),
  url: CalendarFeedUrlSchema,
  color: FeedColorSchema.default(null),
});
export type CalendarFeedCreate = z.infer<typeof CalendarFeedCreateSchema>;

/** `PUT /api/calendar/feeds/:id`. A field left out stays as it is. */
export const CalendarFeedUpdateSchema = z.object({
  label: z.string().trim().min(1).max(60).optional(),
  url: CalendarFeedUrlSchema.optional(),
  color: FeedColorSchema.optional(),
  enabled: z.boolean().optional(),
});
export type CalendarFeedUpdate = z.infer<typeof CalendarFeedUpdateSchema>;

/** Meetings added in Relay, kept at most. */
export const LOCAL_MEETINGS_MAX = 300;
/** The `CalendarSource` id of meetings added in Relay. */
export const LOCAL_SOURCE_ID = 'local';

const HttpsLinkSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((v) => safeExternalUrl(v) !== null, 'an https:// link')
  .nullable();

/** Weekly repeat: on these weekdays (0 = Sunday) until this calendar date (inclusive). */
export const LocalRepeatSchema = z.object({
  weekdays: z.array(z.int().min(0).max(6)).min(1).max(7),
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export type LocalRepeat = z.infer<typeof LocalRepeatSchema>;

/** What you type when adding or editing a meeting in Relay. */
export const LocalMeetingInputSchema = z
  .object({
    title: z.string().trim().min(1).max(300),
    start: EpochMsSchema,
    end: EpochMsSchema,
    /** The browser's IANA zone: a weekly repeat keeps its wall-clock time in it. */
    timeZone: z.string().min(1).max(64),
    joinUrl: HttpsLinkSchema.default(null),
    place: z.string().trim().max(200).nullable().default(null),
    notes: z.string().trim().max(2000).nullable().default(null),
    repeat: LocalRepeatSchema.nullable().default(null),
    /**
     * E-mail addresses to invite. Saved to an account, the calendar mails them the invitation; kept in Relay, nobody
     * is mailed (Relay offers the invite text and an .ics file instead).
     */
    guests: z.array(z.email().max(254).toLowerCase()).max(INVITE_MAX).default([]),
    /**
     * A call link the calendar makes with the event: `meet` (Google account), `teams` (Microsoft work account).
     * `none`: use `joinUrl` as typed.
     */
    conference: z.enum(['none', 'meet', 'teams']).default('none'),
  })
  .refine((m) => m.end > m.start, { message: 'ends before it starts', path: ['end'] })
  .refine((m) => m.end - m.start <= 24 * 3_600_000, {
    message: 'longer than a day',
    path: ['end'],
  });
export type LocalMeetingInput = z.infer<typeof LocalMeetingInputSchema>;

/** A meeting added in Relay (`state.calendar.local`). Repeating ones carry the occurrences you removed in `skip`. */
export const LocalMeetingSchema = z.object({
  id: z.string(),
  title: z.string(),
  start: EpochMsSchema,
  end: EpochMsSchema,
  timeZone: z.string(),
  joinUrl: z.string().nullable(),
  place: z.string().nullable(),
  notes: z.string().nullable(),
  repeat: LocalRepeatSchema.nullable(),
  /** Addresses kept with it (nobody is mailed from Relay). */
  guests: z.array(z.string()).default([]),
  /** Starts of removed occurrences. */
  skip: z.array(EpochMsSchema),
  createdAt: EpochMsSchema,
});
export type LocalMeeting = z.infer<typeof LocalMeetingSchema>;

/**
 * `POST /api/calendar/local`: the meeting, and where to save it. `target` is a writable `CalendarSource` id; `local`
 * (Relay only) is always one.
 */
export const LocalMeetingCreateSchema = z.object({
  meeting: LocalMeetingInputSchema,
  target: z.string().min(1).max(120).default(LOCAL_SOURCE_ID),
});
export type LocalMeetingCreate = z.infer<typeof LocalMeetingCreateSchema>;

/**
 * `PUT /api/calendar/events`: change a meeting you organise on a Google or Microsoft account. The guests get the
 * calendar's update (and the ones taken off a cancellation). Its description is left as it is. A repeating meeting
 * changes only this occurrence.
 */
export const AccountMeetingEditSchema = z
  .object({
    id: z.string().min(1).max(600),
    title: z.string().trim().min(1).max(300),
    start: EpochMsSchema,
    end: EpochMsSchema,
    timeZone: z.string().min(1).max(64),
    joinUrl: HttpsLinkSchema.default(null),
    place: z.string().trim().max(200).nullable().default(null),
    guests: z.array(z.email().max(254).toLowerCase()).max(INVITE_MAX).default([]),
    conference: z.enum(['none', 'meet', 'teams']).default('none'),
  })
  .refine((m) => m.end > m.start, { message: 'ends before it starts', path: ['end'] });
export type AccountMeetingEdit = z.infer<typeof AccountMeetingEditSchema>;

/** What a new meeting turned into: the call link the calendar made, its page, and how many were invited. */
export interface MeetingCreated {
  target: string;
  joinUrl: string | null;
  htmlLink: string | null;
  /** Invitations the calendar sends (0 when kept in Relay). */
  invited: number;
  /** A call link was asked for (`conference`) but has not come back yet: the next read fills it. */
  linkPending: boolean;
}

/** `POST /api/calendar/local` answers the refreshed list plus what was made. */
export type MeetingCreateResult = MeetingList & { created: MeetingCreated };

/** Someone to invite, from what Relay already reads: guests of your meetings and people you invited before. */
export interface PersonHit {
  email: string;
  name: string | null;
  /** Meetings shared with them in the range Relay reads, plus past invitations from Relay. */
  count: number;
  /**
   * Where Relay knows them from: a meeting it reads, an invitation from Relay, your Google contacts (saved or
   * e-mailed), or your company's directory.
   */
  source: 'met' | 'invited' | 'contact' | 'directory';
}

/** `GET /api/calendar/people`: suggestions, and whether Google contacts could add to them. */
export interface PeopleResult {
  people: PersonHit[];
  /** `on`: contacts searched. `allow`: the main Google sign-in can, after one more permission. `off`: no Google. */
  contacts: 'on' | 'allow' | 'off';
  /**
   * Allowed, but Google refused: `api_off` (the People API is off in the Cloud project), `scope` (a scope missing on
   * the consent screen). Null when it worked or was not asked.
   */
  problem?: 'api_off' | 'scope' | null;
  /** The page that fixes `problem`: the People API switch of Relay's own Cloud project, or its scopes page. */
  fixUrl?: string | null;
}

export const IMPORT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;

/**
 * `POST /api/calendar/import/parse`: a schedule to read. Screenshots and text go to the AI; an `.ics` file is read
 * directly. Nothing is saved: the answer is a list of drafts to check.
 */
export const MeetingImportRequestSchema = z.object({
  text: z.string().max(20_000).default(''),
  images: z
    .array(
      z.object({
        mediaType: z.enum(IMPORT_IMAGE_TYPES),
        dataBase64: z
          .string()
          .regex(/^[A-Za-z0-9+/=]+$/)
          .max(6_000_000),
      }),
    )
    .max(3)
    .default([]),
  ics: z.string().max(4_000_000).nullable().default(null),
  timeZone: z.string().min(1).max(64),
});
export type MeetingImportRequest = z.infer<typeof MeetingImportRequestSchema>;

export const MeetingImportResultSchema = z.object({
  drafts: z.array(LocalMeetingInputSchema),
  /** What could not be read, worded for a person, or null. */
  note: z.string().nullable(),
  /** The agent and model that read the text and screenshots; null for an .ics file (read without AI). */
  generatedBy: AiGeneratedBySchema.nullable(),
});
export type MeetingImportResult = z.infer<typeof MeetingImportResultSchema>;

/** `POST /api/calendar/quick`: one sentence about a meeting, turned into a draft to check. Nothing is saved. */
export const MeetingQuickRequestSchema = z.object({
  text: z.string().trim().min(1).max(1000),
  timeZone: z.string().min(1).max(64),
});
export type MeetingQuickRequest = z.infer<typeof MeetingQuickRequestSchema>;

/** A name in the sentence that matched no one, or several people: the form asks which. */
export interface MeetingQuickGuess {
  name: string;
  options: PersonHit[];
}

export interface MeetingQuickResult {
  title: string;
  /** Null when the sentence named no day or time: the form keeps its own default. */
  start: number | null;
  minutes: number | null;
  repeat: LocalRepeat | null;
  /** E-mails written out, or names that matched exactly one person. */
  guests: string[];
  unsure: MeetingQuickGuess[];
  conference: 'none' | 'meet' | 'teams';
  place: string | null;
  notes: string | null;
  note: string | null;
  /** The agent and model that read the sentence; null when no AI was asked (a plain e-mail list). */
  generatedBy: AiGeneratedBy | null;
}

/** `POST /api/calendar/agenda`: a short agenda for the Schedule form's notes. */
export const MeetingAgendaRequestSchema = z.object({
  title: z.string().trim().min(1).max(300),
  minutes: z.int().min(5).max(1440),
  guests: z.array(z.string().max(254)).max(INVITE_MAX).default([]),
  notes: z.string().max(2000).default(''),
});
export type MeetingAgendaRequest = z.infer<typeof MeetingAgendaRequestSchema>;

export const MEETING_MESSAGE_KINDS = ['late', 'cant', 'move'] as const;

/** `POST /api/calendar/message`: a short message about a meeting, to copy or e-mail. */
export const MeetingMessageRequestSchema = z.object({
  kind: z.enum(MEETING_MESSAGE_KINDS),
  title: z.string().trim().min(1).max(300),
  start: EpochMsSchema,
  end: EpochMsSchema,
  timeZone: z.string().min(1).max(64),
  minutes: z.int().min(1).max(240).default(10),
  extra: z.string().max(500).default(''),
});
export type MeetingMessageRequest = z.infer<typeof MeetingMessageRequestSchema>;

/** `POST /api/calendar/brief`: a few points to read before a meeting, from what Relay already knows. */
/**
 * The Google Meet transcript of a meeting that has ended, read for its follow-up (opt-in `transcripts` on the main
 * Google sign-in). `ready`: `text` holds it, one speaker per line. `live`: the call is still on. `pending`: Google is
 * still writing it. `none`: no transcript (transcription was off, or you did not organise it). `not_meet`: not a
 * Google Meet call. `allow`: one Allow away. `off`: Google is not signed in through Relay. `unavailable`: the Meet API
 * refused (switched off for the project or the account).
 */
export interface MeetingTranscript {
  state: 'ready' | 'live' | 'pending' | 'none' | 'not_meet' | 'allow' | 'off' | 'unavailable';
  text: string;
  /** Longer than a follow-up takes: the end was left out. */
  cut: boolean;
  speakers: number;
}

/** Find a time: free slots for you and, where a calendar shares it, your guests. */
export const FindTimeRequestSchema = z
  .object({
    /** Minutes. */
    length: z.number().int().min(5).max(480),
    guests: z.array(z.email().max(254).toLowerCase()).max(50).default([]),
    /** Search from (default now) to (default a week later); at most 21 days. */
    from: EpochMsSchema.optional(),
    to: EpochMsSchema.optional(),
    timeZone: z.string().min(1).max(64),
    /** Working hours, minutes after midnight in `timeZone`. */
    dayStart: z
      .number()
      .int()
      .min(0)
      .max(1439)
      .default(9 * 60),
    dayEnd: z
      .number()
      .int()
      .min(1)
      .max(1440)
      .default(18 * 60),
    weekends: z.boolean().default(false),
    count: z.number().int().min(1).max(10).default(3),
    /** The meeting being moved: its own time is not busy. */
    ignore: z.string().max(600).optional(),
  })
  .refine((r) => r.dayEnd > r.dayStart, { message: 'working day ends before it starts' });
export type FindTimeRequest = z.infer<typeof FindTimeRequestSchema>;

export interface FreeSlot {
  start: number;
  end: number;
  /** Right next to another meeting: no break before or after. */
  tight: boolean;
}

export interface FindTimeGuest {
  email: string;
  /** `checked`: their busy times were read. `hidden`: their calendar does not share it. `unknown`: not asked. */
  state: 'checked' | 'hidden' | 'unknown';
  /** The account that read it. */
  via: string | null;
}

export interface FindTimeResult {
  slots: FreeSlot[];
  guests: FindTimeGuest[];
  /** Guests' free/busy through the main Google sign-in: on, one Allow away, or not with this sign-in. */
  freebusy: 'on' | 'allow' | 'off';
  from: number;
  to: number;
}

/**
 * Steps of a brief or follow-up, as they happen. Brief: `meeting` (guests), `mrs` and `cards` (related of all open),
 * `notes` (earlier notes found or not), `ai` (the engine thinking), `links`, `done`. Follow-up: `read` (the notes),
 * `ai`, `saved`, `done`.
 */
export const MEETING_AI_STAGES = [
  'meeting',
  'mrs',
  'cards',
  'notes',
  'read',
  'ai',
  'links',
  'saved',
  'done',
] as const;
export const MeetingAiStageSchema = z.enum(MEETING_AI_STAGES);
export type MeetingAiStage = z.infer<typeof MeetingAiStageSchema>;

export const MeetingBriefRequestSchema = z.object({
  id: z.string().min(1).max(600),
  timeZone: z.string().min(1).max(64),
  /** Make it again instead of returning the one kept for this occurrence. */
  fresh: z.boolean().default(false),
  /** Its steps come back as `meeting.ai.progress` events with this id. */
  progressId: z.string().uuid().optional(),
});
export type MeetingBriefRequest = z.infer<typeof MeetingBriefRequestSchema>;

export interface MeetingBriefPoint {
  text: string;
  /** What the point is about, when it is one thing Relay knows: an MR, a Notion card, or earlier notes. */
  kind: 'mr' | 'card' | 'notes' | null;
  /** Where that thing opens (an MR or card page; earlier notes have none). */
  url: string | null;
  /** Short name of the thing: `!231`, the card title. */
  label: string | null;
}

export interface MeetingBrief {
  points: MeetingBriefPoint[];
  madeAt: number;
  /** The agent and model that wrote it; absent on a brief kept from before this was recorded. */
  generatedBy?: AiGeneratedBy;
  /** What was looked at, so an empty-handed brief can say so. */
  looked: { mrs: number; cards: number; notes: boolean };
}

/** `POST /api/calendar/followup`: notes after a meeting → summary, decisions, actions, an e-mail. Nothing is sent. */
export const MeetingFollowupRequestSchema = z.object({
  /** The meeting, to keep the result with it (and for the next brief of the same series). Null = none. */
  id: z.string().min(1).max(600).nullable().default(null),
  title: z.string().trim().min(1).max(300),
  start: EpochMsSchema,
  end: EpochMsSchema,
  guests: z.array(z.string().max(320)).max(INVITE_MAX).default([]),
  notes: z.string().trim().min(1).max(20_000),
  timeZone: z.string().min(1).max(64),
  /** Its steps come back as `meeting.ai.progress` events with this id. */
  progressId: z.string().uuid().optional(),
});
export type MeetingFollowupRequest = z.infer<typeof MeetingFollowupRequestSchema>;

export interface MeetingFollowupAction {
  text: string;
  owner: string | null;
  /** `YYYY-MM-DD`. */
  due: string | null;
}

export interface MeetingFollowup {
  /** The meeting it belongs to, when there is one. */
  id: string | null;
  title: string;
  summary: string;
  decisions: string[];
  actions: MeetingFollowupAction[];
  subject: string;
  email: string;
  /** The notes it was made from, to edit and make again. */
  notes: string;
  madeAt: number;
  /** The agent and model that wrote it; absent on a follow-up kept from before this was recorded. */
  generatedBy?: AiGeneratedBy;
}

/** `POST /api/calendar/local/batch`: the drafts you kept, saved in one go. */
export const LocalMeetingBatchSchema = z.object({
  meetings: z.array(LocalMeetingInputSchema).min(1).max(100),
  target: z.string().min(1).max(120).default(LOCAL_SOURCE_ID),
});
export type LocalMeetingBatch = z.infer<typeof LocalMeetingBatchSchema>;

/** Extra calendar accounts (Google today), signed in on their own next to the main Google sign-in. */
export const CALENDAR_MAX_ACCOUNTS = 5;

export const CalendarAccountSchema = z.object({
  id: z.string(),
  provider: z.enum(['google', 'microsoft']),
  /** The account's e-mail. */
  email: z.string().nullable(),
  calendarIds: z.array(CalendarIdSchema),
  /** Relay may add meetings to it (the sign-in includes the write scope). */
  writable: z.boolean(),
  /** Relay may make meeting links with it (Google Meet / Microsoft Teams scope granted). */
  canMeet: z.boolean(),
  color: z.string().nullable(),
  lastSyncAt: EpochMsSchema.nullable(),
  lastError: z.string().nullable(),
  meetingCount: z.int().nonnegative(),
});
export type CalendarAccount = z.infer<typeof CalendarAccountSchema>;

/** `PUT /api/calendar/accounts/:id`. */
export const CalendarAccountUpdateSchema = z.object({
  calendarIds: z.array(CalendarIdSchema).min(1).max(10).optional(),
  color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .nullable()
    .optional(),
});
export type CalendarAccountUpdate = z.infer<typeof CalendarAccountUpdateSchema>;

/**
 * `POST /api/calendar/accounts/connect`: `write` asks to add meetings too, `meet` to make meeting links; `accountId`
 * re-signs one in.
 */
export const CalendarAccountConnectSchema = z.object({
  provider: z.enum(['google', 'microsoft']).default('google'),
  write: z.boolean().default(false),
  meet: z.boolean().default(false),
  accountId: z.string().max(40).optional(),
});
export type CalendarAccountConnect = z.infer<typeof CalendarAccountConnectSchema>;

/** `GET /api/calendar/accounts`: the extra accounts and which kinds can be added here. */
export interface CalendarAccountsView {
  accounts: CalendarAccount[];
  providers: {
    google: boolean;
    microsoft: boolean;
    /** The redirect to register in the Microsoft app, when it is set up. */
    microsoftRedirectUri: string | null;
  };
}

// ───────────────────────────── meeting links ─────────────────────────────

/**
 * "Create a link for later" / "Start an instant meeting": a Google Meet room (Meet API `spaces.create`) or a Teams
 * meeting (Graph `onlineMeetings`), made without a calendar event.
 */
export const MEET_LINK_PROVIDERS = ['meet', 'teams'] as const;
export const MeetLinkProviderSchema = z.enum(MEET_LINK_PROVIDERS);
export type MeetLinkProvider = z.infer<typeof MeetLinkProviderSchema>;

/** The main Google sign-in as a link maker; extra accounts are `google:<id>` / `microsoft:<id>`. */
export const MAIN_GOOGLE_MAKER = 'google';

/** An account that can make links, or could once allowed (`ready: false`: the sign-in lacks the scope). */
export const MeetLinkMakerSchema = z.object({
  id: z.string().min(1).max(60),
  provider: MeetLinkProviderSchema,
  account: z.string().nullable(),
  ready: z.boolean(),
  /** For "Allow": the extra account id behind it, or null for the main Google sign-in. */
  accountId: z.string().nullable(),
});
export type MeetLinkMaker = z.infer<typeof MeetLinkMakerSchema>;

/** A link Relay made, kept in "Your links" (`state.calendar.links`, the newest 20). */
export const MeetLinkSchema = z.object({
  id: z.string(),
  provider: MeetLinkProviderSchema,
  maker: z.string(),
  account: z.string().nullable(),
  uri: z.string(),
  /** `abc-defg-hij` (Meet), when the provider gives one. */
  code: z.string().nullable(),
  name: z.string().nullable(),
  createdAt: EpochMsSchema,
});
export type MeetLink = z.infer<typeof MeetLinkSchema>;

export const MEET_LINKS_MAX = 20;

/**
 * `POST /api/calendar/links`: make a link with `maker`. `instant` also adds it as a meeting now (for an hour, titled
 * `title`) marked joined, so it shows live and the alert leaves it alone.
 */
export const MeetLinkCreateSchema = z.object({
  maker: z.string().min(1).max(60),
  name: z.string().trim().max(120).nullable().default(null),
  instant: z.boolean().default(false),
  title: z.string().trim().min(1).max(300).default('Instant meeting'),
  timeZone: z.string().min(1).max(64).default('UTC'),
});
export type MeetLinkCreate = z.infer<typeof MeetLinkCreateSchema>;

/** `PUT /api/calendar/links/:id`: rename it. */
export const MeetLinkUpdateSchema = z.object({
  name: z.string().trim().max(120).nullable(),
});

/** `GET /api/calendar/links`. */
export interface MeetLinksView {
  makers: MeetLinkMaker[];
  links: MeetLink[];
}

/** `POST /api/calendar/links`: the link, and the meeting an instant one became. */
export interface MeetLinkCreated {
  link: MeetLink;
  meetingId: string | null;
}
