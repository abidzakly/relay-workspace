import { randomBytes } from 'node:crypto';
import {
  CalendarConfigSchema,
  markKeyOne,
  markKeySeries,
  MeetingPresenceSchema,
  PriorityMarksSchema,
  resolvePriority,
  type MeetingPresence,
  type MeetingPresenceBody,
  type MeetingPriorityBody,
  type PriorityMarks,
  type CalendarConfig,
  type CalendarConfigUpdate,
  type CalendarStatus,
  type MeetingList,
  type CalendarListResult,
  type CalendarSource,
  type Holiday,
  LOCAL_SOURCE_ID,
  type LocalMeetingBatch,
  type LocalMeetingCreate,
  type MeetLinkCreate,
  type MeetLinkCreated,
  type AccountMeetingEdit,
  type Meeting,
  type MeetingCreated,
  type PeopleResult,
  type FindTimeGuest,
  type FindTimeRequest,
  type FindTimeResult,
  type MeetingTranscript,
  isHolidayCalendar,
} from '@relay/shared';
import { listCalendars } from './calendarList';
import {
  ACCOUNT_SOURCE_PREFIX,
  AccountError,
  GoogleAccounts,
  deleteGoogleEvent,
  insertGoogleEvent,
  patchGoogleEvent,
  type CreatedEvent,
} from './googleAccounts';
import { INVITED_KEY, rememberInvited, searchPeople, type InvitedEntry } from './people';
import { PeopleDirectory } from './peopleDirectory';
import { validZone } from './zoned';
import { meetCodeOf, readTranscript } from './meetTranscripts';
import { dayBounds, freeSlots, googleFreeBusy, type Busy, type GuestBusy } from './findTime';
import { IcsFeedService } from './icsFeeds';
import { LocalMeetingError, LocalMeetings } from './localMeetings';
import { MeetLinks } from './meetLinks';
import { MS_SOURCE_PREFIX, MicrosoftAccounts, type MicrosoftClient } from './microsoftAccounts';
import type { ConfigStore } from '../../config/store';
import type { EventBus } from '../../sync/eventBus';
import type { Logger } from '../../util/logger';
import type { HttpClient } from '../httpClient';
import type { Notifier } from '../notifier';
import { OAuthError, type OAuthHub } from '../oauth/oauthHub';
import {
  authUrl,
  exchangeCode,
  GOOGLE_SOURCE_ID,
  GoogleError,
  listEvents,
  makePkce,
  refreshAccess,
  revoke,
  type RawMeeting,
} from './googleCalendar';

/**
 * Google Calendar meetings for the floating alert. A light poll (once a minute while connected and switched on) keeps
 * today's meetings in memory; a timer fires at the next start so the push notification is on time. Read-only: nothing
 * here writes to Google. Everything is kept in `settings` rows (no table of its own):
 *   state.calendar.config     client id, calendar ids, lead time
 *   state.calendar.account    the connected Google account's e-mail
 *   state.calendar.dismissed  meeting id -> its end (pruned once it is over)
 *   state.calendar.presence   meeting id -> { status, at, end }: joined / here / ended (pruned once it is over)
 *   state.calendar.marks      hand-set priorities (`one:<id>` / `series:<calendarId>|<seriesId>` -> level)
 *   state.calendar.holidays   public holidays of the holiday calendars, shown on Meetings
 *   secret.gcal.clientSecret  the OAuth client secret        (encrypted)
 *   secret.gcal.refreshToken  the refresh token              (encrypted)
 * With "Connect with Google" (`OAuthHub`, client from .env) the sign-in lives in `secret.oauth.google` instead, shared
 * with Drive. A client pasted in Advanced (the `gcal.*` rows) still wins, so an existing setup keeps working.
 * Calendar feeds (iCal links: Outlook, an LMS, another Google account) are read by `IcsFeedService` and merged here, so
 * the alert, the start push and the day-before reminder work for them too.
 */

/** Also read by the config backup (`services/configBackup.ts`). */
export const CALENDAR_CONFIG_KEY = 'calendar.config';
export const CALENDAR_CLIENT_SECRET_KEY = 'gcal.clientSecret';
const CONFIG = CALENDAR_CONFIG_KEY;
const ACCOUNT = 'calendar.account';
const DISMISSED = 'calendar.dismissed';
const PRESENCE = 'calendar.presence';
const HOLIDAYS = 'calendar.holidays';
/** Last browser zone a meeting was booked in (`timeZone()`). */
const ZONE_KEY = 'calendar.timeZone';
const LINK_DEDUPE_MS = 5_000;

/** Public holidays read from the holiday calendars, kept across restarts. */
interface StoredHolidays {
  at: number;
  /** The holiday calendar ids they were read from (a change re-reads at once). */
  ids: string[];
  list: Holiday[];
}

interface PresenceMark {
  status: MeetingPresence;
  at: number;
  /** The meeting's end, to prune the mark once it is over. */
  end: number;
}
/** Hand-set priorities. Also read by the config backup. */
export const CALENDAR_MARKS_KEY = 'calendar.marks';
const CLIENT_SECRET = CALENDAR_CLIENT_SECRET_KEY;
const REFRESH_TOKEN = 'gcal.refreshToken';

export const CALENDAR_POLL_MS = 60_000;
/** Read from 12 h back (a long meeting already under way) to `lookAheadDays` ahead. */
const LOOK_BACK_MS = 12 * 3_600_000;
/** Ended meetings listed for a follow-up. */
const ENDED_MAX = 8;
const DAY_MS = 24 * 3_600_000;
const OAUTH_TTL_MS = 10 * 60_000;
/** A push for a meeting that started longer ago than this is not sent (a restart mid-meeting must not ping). */
const NOTIFY_GRACE_MS = 5 * 60_000;
/** Key meetings get a reminder this long before they start. */
const REMIND_BEFORE_MS = DAY_MS;
/** Read at least this far ahead, so the day-before reminder sees tomorrow even when the page shows 24 hours. */
const MIN_READ_AHEAD_MS = DAY_MS + 2 * 3_600_000;
/** Holiday calendars are re-read at most this often: they change a few times a year. */
const HOLIDAY_REFRESH_MS = 6 * 3_600_000;
/** Holidays are read this far ahead of today: well past the range the Meetings page shows. */
const HOLIDAY_AHEAD_DAYS = 100;
/** Hand-set priorities kept at most. */
const MAX_MARKS = 500;

export class OAuthStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OAuthStateError';
  }
}

export interface CalendarServiceDeps {
  config: Pick<
    ConfigStore,
    'getGlobalStored' | 'getState' | 'setState' | 'getSecret' | 'setSecret'
  >;
  http: HttpClient;
  bus: EventBus;
  notifier?: Pick<Notifier, 'notifyCockpit'>;
  log: Logger;
  /** Where Google sends the browser back: `http://127.0.0.1:<port>/api/calendar/oauth/callback`. */
  redirectUri: string;
  /** The shared Google sign-in ("Connect with Google"). */
  oauth?: Pick<
    OAuthHub,
    | 'hasGoogleFeature'
    | 'accessToken'
    | 'invalidate'
    | 'disconnect'
    | 'connection'
    | 'beginGoogleAccount'
    | 'refreshGoogleAccount'
    | 'revokeGoogleAccount'
  >;
  /** Outlook / Microsoft 365 sign-in app (from `.env`). */
  microsoft?: MicrosoftClient;
  now?: () => number;
}

type Raw = RawMeeting;

/** An account service that takes new meetings. */
type AccountWriter = Pick<GoogleAccounts, 'create' | 'list'>;

/**
 * The console page that turns the People API on (in the project Google named), or the scopes page, opened in the
 * signed-in account (`authuser`) instead of whichever Google account the browser lists first.
 */
function peopleFixUrl(
  problem: PeopleResult['problem'],
  project: string | null,
  account: string | null,
): string | null {
  if (!problem) return null;
  const u = new URL(
    problem === 'api_off'
      ? 'https://console.cloud.google.com/apis/library/people.googleapis.com'
      : 'https://console.cloud.google.com/auth/scopes',
  );
  if (project) u.searchParams.set('project', project);
  if (account) u.searchParams.set('authuser', account);
  return u.toString();
}

/** Suggestions shown for one search. */
const PEOPLE_LIMIT = 8;

/** A Google event page opened in `email`'s account (`authuser`), when it is a Google link. */
export function withAuthUser(url: string, email: string | null): string {
  if (!email) return url;
  try {
    const u = new URL(url);
    if (!/(^|\.)google\.com$/.test(u.hostname)) return url;
    u.searchParams.set('authuser', email);
    return u.toString();
  } catch {
    return url;
  }
}

export class CalendarService {
  private readonly now: () => number;
  private pollTimer: NodeJS.Timeout | undefined;
  private startTimer: NodeJS.Timeout | undefined;
  private stopped = true;
  private access: { token: string; expiresAt: number } | undefined;
  private meetings: Raw[] = [];
  private lastSyncAt: number | null = null;
  private lastError: string | null = null;
  private readonly pending = new Map<string, { verifier: string; at: number }>();
  private readonly notified = new Set<string>();
  private inFlight: Promise<void> | undefined;
  /** Calendar feeds (iCal links). */
  readonly feeds: IcsFeedService;
  /** Meetings added in Relay. */
  readonly local: LocalMeetings;
  /** More Google accounts (needs the shared Google sign-in client). */
  readonly accounts: GoogleAccounts | undefined;
  /** Outlook / Microsoft 365 accounts. */
  readonly microsoft: MicrosoftAccounts;
  /** Meeting links made without an event ("for later", "instant"). */
  readonly links: MeetLinks;
  private readonly directory: PeopleDirectory;
  /** The same link request again within a few seconds (a double click, a retry) gets the first answer. */
  private readonly linkRequests = new Map<string, { at: number; job: Promise<MeetLinkCreated> }>();

  constructor(private readonly d: CalendarServiceDeps) {
    this.now = d.now ?? Date.now;
    this.feeds = new IcsFeedService({
      config: d.config,
      http: d.http,
      log: d.log,
      now: this.now,
      enabled: () => this.enabled(),
      window: () => this.readWindow(),
      onChange: () => this.afterRead(),
    });
    this.local = new LocalMeetings({
      config: d.config,
      now: this.now,
      onChange: () => this.afterRead(),
    });
    this.accounts = d.oauth
      ? new GoogleAccounts({
          config: d.config,
          http: d.http,
          log: d.log,
          oauth: d.oauth,
          now: this.now,
          enabled: () => this.enabled(),
          window: () => this.readWindow(),
          onChange: () => this.afterRead(),
        })
      : undefined;
    this.microsoft = new MicrosoftAccounts({
      config: d.config,
      http: d.http,
      log: d.log,
      client: d.microsoft,
      now: this.now,
      enabled: () => this.enabled(),
      window: () => this.readWindow(),
      onChange: () => this.afterRead(),
    });
    this.directory = new PeopleDirectory({
      http: d.http,
      log: d.log,
      now: this.now,
      token: () =>
        d.oauth ? d.oauth.accessToken('google') : Promise.reject(new Error('no Google sign-in')),
    });
    this.links = new MeetLinks({
      config: d.config,
      http: d.http,
      log: d.log,
      oauth: d.oauth,
      mainIsHub: () => this.googleMode() !== 'token' && !this.ownConnected(),
      google: this.accounts,
      microsoft: this.microsoft,
      onChange: () => this.changed(),
      now: this.now,
    });
  }

  /**
   * Makes a meeting link. An instant one also becomes a meeting from now for an hour, marked joined: the page shows
   * it live and the alert leaves it alone.
   */
  createLink(body: MeetLinkCreate): Promise<MeetLinkCreated> {
    const t = this.now();
    for (const [k, v] of this.linkRequests)
      if (t - v.at > LINK_DEDUPE_MS) this.linkRequests.delete(k);
    const key = `${body.maker}|${body.name ?? ''}|${body.instant}`;
    const seen = this.linkRequests.get(key);
    if (seen) return seen.job;
    const job = this.makeLink(body);
    this.linkRequests.set(key, { at: t, job });
    job.catch(() => this.linkRequests.delete(key));
    return job;
  }

  /** The browser zone the user last booked in: the default for an agent that books without one. */
  timeZone(): string {
    const z = this.d.config.getState<string>(ZONE_KEY);
    return typeof z === 'string' && z ? z : Intl.DateTimeFormat().resolvedOptions().timeZone;
  }

  private noteZone(zone: string): void {
    if (zone && zone !== 'UTC' && this.d.config.getState<string>(ZONE_KEY) !== zone) {
      this.d.config.setState(ZONE_KEY, zone);
    }
  }

  private async makeLink(body: MeetLinkCreate): Promise<MeetLinkCreated> {
    this.noteZone(body.timeZone);
    const link = await this.links.create(body.maker, body.name);
    if (!body.instant) return { link, meetingId: null };
    const start = Math.floor(this.now() / 60_000) * 60_000;
    try {
      const m = this.local.create({
        guests: [],
        conference: 'none',
        title: body.name || body.title,
        start,
        end: start + 60 * 60_000,
        timeZone: body.timeZone,
        joinUrl: link.uri,
        place: null,
        notes: null,
        repeat: null,
      });
      const meetingId = `${LOCAL_SOURCE_ID}|${m.id}|${start}`;
      this.setPresence({ id: meetingId, status: 'joined' });
      return { link, meetingId };
    } catch (e) {
      // The room exists either way: hand the link back even when it could not be listed (Relay's meetings are full).
      if (e instanceof LocalMeetingError) return { link, meetingId: null };
      throw e;
    }
  }

  /** The range every source is read over: 12 h back to `lookAheadDays` ahead (at least past tomorrow). */
  private readWindow(): { from: number; to: number } {
    const t = this.now();
    const cfg = this.getConfig();
    return {
      from: t - LOOK_BACK_MS,
      to: t + Math.max(cfg.lookAheadDays * DAY_MS, MIN_READ_AHEAD_MS),
    };
  }

  /** Google's meetings, the feeds' and the ones added in Relay, in start order. */
  private all(): Raw[] {
    const extra = [
      ...(this.accounts?.meetings() ?? []),
      ...this.microsoft.meetings(),
      ...this.feeds.meetings(),
      ...this.local.meetings(this.readWindow()),
    ];
    if (extra.length === 0) return this.meetings;
    return [...this.meetings, ...extra].sort(
      (a, b) => a.start - b.start || a.id.localeCompare(b.id),
    );
  }

  /** Relay itself as a source: always a place to save to. */
  private localSource(): CalendarSource {
    return {
      id: LOCAL_SOURCE_ID,
      kind: 'local',
      label: null,
      account: null,
      color: null,
      writable: true,
    };
  }

  /** Where a new meeting can be saved: Relay first, then writable accounts. */
  targets(): CalendarSource[] {
    return [this.localSource(), ...this.sources().filter((s) => s.writable && s.kind !== 'local')];
  }

  /** The sources that are on, for the Meetings page. */
  sources(): CalendarSource[] {
    if (!this.enabled()) return [];
    const google: CalendarSource[] = this.connected()
      ? [
          {
            id: GOOGLE_SOURCE_ID,
            kind: 'google',
            label: null,
            account: this.status().accountEmail,
            color: null,
            writable: this.mainCanSave(),
          },
        ]
      : [];
    const local = this.local.list().length > 0 ? [this.localSource()] : [];
    return [
      ...google,
      ...(this.accounts?.sources() ?? []),
      ...this.microsoft.sources(),
      ...this.feeds.sources(),
      ...local,
    ];
  }

  /**
   * Saves a new meeting where you chose: in Relay (`local`), or in a writable account. Each writable account kind
   * registers here; an unknown or read-only target is refused.
   */
  async createMeeting(body: LocalMeetingCreate): Promise<MeetingCreated> {
    const m = body.meeting;
    this.noteZone(m.timeZone);
    if (body.target === LOCAL_SOURCE_ID) {
      // Kept in Relay: nobody is mailed, and a link "made with the event" cannot be (the dialog makes one first).
      this.local.create({ ...m, conference: 'none' });
      this.noteInvited(m.guests);
      return {
        target: body.target,
        joinUrl: m.joinUrl,
        htmlLink: null,
        invited: 0,
        linkPending: false,
      };
    }
    if (body.target === GOOGLE_SOURCE_ID && this.mainCanSave()) {
      const made = await this.mainCreate(m);
      this.noteInvited(m.guests);
      return {
        target: body.target,
        ...made,
        htmlLink: made.htmlLink
          ? withAuthUser(made.htmlLink, this.sourceAccount(body.target))
          : null,
      };
    }
    const account = this.accountOf(body.target);
    if (!account)
      throw new LocalMeetingError('That calendar does not take new meetings from Relay.');
    const [made] = await this.accountCreate(account, [m]);
    this.noteInvited(m.guests);
    return {
      target: body.target,
      ...made!,
      htmlLink:
        made?.htmlLink && body.target.startsWith(ACCOUNT_SOURCE_PREFIX)
          ? withAuthUser(made.htmlLink, this.sourceAccount(body.target))
          : (made?.htmlLink ?? null),
    };
  }

  /** People to invite matching `q`: guests of the meetings Relay reads, and people invited from Relay before. */
  async people(q: string): Promise<PeopleResult> {
    const own = [
      this.status().accountEmail,
      ...(this.accounts?.list() ?? []).map((a) => a.email),
      ...this.microsoft.list().map((a) => a.email),
    ]
      .filter((e): e is string => !!e)
      .map((e) => e.toLowerCase());
    const local = searchPeople({
      meetings: this.enabled() ? this.all() : [],
      invited: this.d.config.getState<InvitedEntry[]>(INVITED_KEY) ?? [],
      own,
      q,
      limit: PEOPLE_LIMIT,
    });
    const contacts = this.contactsState();
    if (contacts !== 'on' || local.length >= PEOPLE_LIMIT) return { people: local, contacts };
    // Fill up with Google's people: the directory and your contacts, after the ones you meet already.
    const known = new Set([...local.map((p) => p.email), ...own]);
    const more = (await this.directory.search(q, PEOPLE_LIMIT)).filter((p) => !known.has(p.email));
    return {
      people: [...local, ...more].slice(0, PEOPLE_LIMIT),
      contacts,
      problem: this.directory.problem,
      fixUrl: peopleFixUrl(
        this.directory.problem,
        this.directory.project,
        this.status().accountEmail,
      ),
    };
  }

  /** Whether Google contacts can be searched now, and the page that fixes it when not (Settings, the Guests field). */
  async peopleStatus(): Promise<PeopleResult> {
    const contacts = this.contactsState();
    if (contacts !== 'on') return { people: [], contacts, problem: null, fixUrl: null };
    const { problem, project } = await this.directory.check();
    return {
      people: [],
      contacts,
      problem,
      fixUrl: peopleFixUrl(problem, project, this.status().accountEmail),
    };
  }

  /**
   * Free slots for a meeting: your busy times are every meeting Relay reads (not declined, not all-day); guests' come
   * from the main Google sign-in (`freebusy`, the calendars your company shares) and then the Microsoft accounts.
   * A guest nobody could read is listed as such: their time is not guessed.
   */
  async findTime(req: FindTimeRequest): Promise<FindTimeResult> {
    const now = this.now();
    const tz = validZone(req.timeZone) ? req.timeZone : this.timeZone();
    const from = Math.max(req.from ?? now, now + 5 * 60_000);
    const to = Math.min(req.to ?? from + 7 * 86_400_000, from + 21 * 86_400_000);
    const busy: Busy[] = this.list()
      .meetings.filter(
        (m) =>
          m.id !== req.ignore && m.end - m.start < 20 * 3_600_000 && m.end > from && m.start < to,
      )
      .map((m) => ({ start: m.start, end: m.end }));

    const freebusy = this.freebusyState();
    const reads: GuestBusy[] = [];
    let left = [...new Set(req.guests)];
    const range = dayBounds(from, to, tz);
    if (left.length > 0 && freebusy === 'on' && this.d.oauth) {
      try {
        const token = await this.d.oauth.accessToken('google');
        const got = await googleFreeBusy(
          this.d.http,
          token,
          left,
          range,
          this.status().accountEmail ?? 'Google',
        );
        reads.push(got);
        left = got.guests.filter((g) => g.state !== 'checked').map((g) => g.email);
      } catch (e) {
        this.d.log.warn({ err: (e as Error).message }, 'find a time: Google free/busy failed');
      }
    }
    if (left.length > 0) reads.push(...(await this.microsoft.schedule(left, range)));

    const guests: FindTimeGuest[] = req.guests.map((email) => {
      const seen = reads.flatMap((r) => r.guests).filter((g) => g.email === email);
      return (
        seen.find((g) => g.state === 'checked') ?? seen[0] ?? { email, state: 'unknown', via: null }
      );
    });
    for (const r of reads) for (const list of r.busy.values()) busy.push(...list);

    const slots = freeSlots(busy, {
      from,
      to,
      length: req.length,
      timeZone: tz,
      dayStart: req.dayStart,
      dayEnd: req.dayEnd,
      weekends: req.weekends,
      count: req.count,
    });
    return { slots, guests, freebusy, from, to };
  }

  /**
   * The Google Meet transcript of a meeting that has ended, for its follow-up. Read through the main Google sign-in
   * when it allowed `transcripts`; Google keeps transcripts for 30 days, of calls you organised with transcription on.
   */
  async transcript(id: string): Promise<MeetingTranscript> {
    const empty = { text: '', cut: false, speakers: 0 };
    const l = this.list();
    const m = [...l.meetings, ...l.ended].find((x) => x.id === id);
    const code = meetCodeOf(m?.joinUrl ?? null);
    if (!m || !code) return { state: 'not_meet', ...empty };
    if (m.end > this.now()) return { state: 'live', ...empty };
    if (this.googleMode() === 'token' || this.ownConnected() || !this.d.oauth) {
      return { state: 'off', ...empty };
    }
    if (!this.d.oauth.connection('google').connected) return { state: 'off', ...empty };
    if (!this.d.oauth.hasGoogleFeature('transcripts')) return { state: 'allow', ...empty };
    const token = await this.d.oauth.accessToken('google');
    return readTranscript(this.d.http, token, { code, start: m.start, end: m.end });
  }

  /** Guests' free/busy through the main Google sign-in: on, one Allow away, or not with this sign-in. */
  private freebusyState(): FindTimeResult['freebusy'] {
    if (this.googleMode() === 'token' || this.ownConnected()) return 'off';
    if (!this.d.oauth?.connection('google').connected) return 'off';
    return this.d.oauth.hasGoogleFeature('freebusy') ? 'on' : 'allow';
  }

  /** Can people be suggested from Google contacts: on, one permission away, or not with this sign-in. */
  private contactsState(): PeopleResult['contacts'] {
    if (this.googleMode() === 'token' || this.ownConnected()) return 'off';
    if (!this.d.oauth?.connection('google').connected) return 'off';
    return this.d.oauth.hasGoogleFeature('contacts') ? 'on' : 'allow';
  }

  private noteInvited(emails: string[]): void {
    if (!emails.length) return;
    const list = this.d.config.getState<InvitedEntry[]>(INVITED_KEY) ?? [];
    this.d.config.setState(INVITED_KEY, rememberInvited(list, emails, this.now()));
  }

  /** Saves several new meetings (an import) where you chose. All or none. */
  async createMeetings(body: LocalMeetingBatch): Promise<number> {
    if (body.target === LOCAL_SOURCE_ID) return this.local.createMany(body.meetings).length;
    if (body.target === GOOGLE_SOURCE_ID && this.mainCanSave()) {
      for (const [i, m] of body.meetings.entries()) {
        try {
          await this.mainCreate(m);
        } catch (e) {
          if (i > 0 && e instanceof LocalMeetingError) {
            throw new LocalMeetingError(`${e.message} (${i} saved before it stopped.)`);
          }
          throw e;
        }
      }
      return body.meetings.length;
    }
    const account = this.accountOf(body.target);
    if (account) return (await this.accountCreate(account, body.meetings)).length;
    throw new LocalMeetingError('That calendar does not take new meetings from Relay.');
  }

  /** The extra account a target names (`google:<id>` or `microsoft:<id>`), when it takes new meetings. */
  private accountOf(target: string): { id: string; via: AccountWriter } | undefined {
    const pick = (prefix: string, svc: AccountWriter | undefined) => {
      if (!svc || !target.startsWith(prefix)) return undefined;
      const id = target.slice(prefix.length);
      return svc.list().some((a) => a.id === id && a.writable) ? { id, via: svc } : undefined;
    };
    return pick(ACCOUNT_SOURCE_PREFIX, this.accounts) ?? pick(MS_SOURCE_PREFIX, this.microsoft);
  }

  /** One by one (no batch insert here); stops at the first refusal and says how many went in. */
  private async accountCreate(
    account: { id: string; via: AccountWriter },
    list: LocalMeetingCreate['meeting'][],
  ): Promise<CreatedEvent[]> {
    const done: CreatedEvent[] = [];
    for (const m of list) {
      try {
        done.push(await account.via.create(account.id, m));
      } catch (e) {
        const msg = e instanceof AccountError ? e.message : 'The calendar could not be reached.';
        throw new LocalMeetingError(
          done.length > 0 ? `${msg} (${done.length} saved before it stopped.)` : msg,
        );
      }
    }
    return done;
  }

  /** Re-reads Google, the extra accounts and every feed now ("Read now"). */
  async refreshAll(): Promise<void> {
    await Promise.all([
      this.refresh(),
      this.feeds.refresh(),
      this.accounts?.refresh(),
      this.microsoft.refresh(),
    ]);
  }

  private afterRead(): void {
    this.notifyStarted();
    this.remindKey();
    this.scheduleNextStart();
    this.changed();
  }

  // ───────────────────────────── lifecycle ─────────────────────────────

  /** Starts the poll loop. Each tick checks the switch and the connection itself, so a change applies at once. */
  start(): void {
    if (this.pollTimer) return;
    this.stopped = false;
    const tick = () => {
      void this.refresh().finally(() => {
        if (!this.stopped) this.pollTimer = setTimeout(tick, CALENDAR_POLL_MS);
      });
    };
    this.pollTimer = setTimeout(tick, 3_000);
    this.feeds.start();
    this.accounts?.start();
    this.microsoft.start();
  }

  stop(): void {
    this.feeds.stop();
    this.accounts?.stop();
    this.microsoft.stop();
    this.stopped = true;
    clearTimeout(this.pollTimer);
    clearTimeout(this.startTimer);
    this.pollTimer = undefined;
    this.startTimer = undefined;
  }

  private enabled(): boolean {
    return this.d.config.getGlobalStored().features.calendar;
  }

  /** Signed in with a client pasted in Advanced. */
  private ownConnected(): boolean {
    return this.googleMode() !== 'connect' && this.ownSignedIn();
  }

  /** A sign-in through the own client is stored (used only in Advanced mode). */
  ownSignedIn(): boolean {
    return !!this.d.config.getSecret(REFRESH_TOKEN);
  }

  /** Google's way in: `connect` (the Google sign-in), `token` (Advanced: the own client). Unset = either. */
  private googleMode() {
    return this.d.config.getGlobalStored().google.authMode;
  }

  /** The main "Connect with Google" sign-in may add events (and invite guests). */
  private mainCanSave(): boolean {
    return this.relayConnected() && !!this.d.oauth?.hasGoogleFeature('calendarWrite');
  }

  /** Can a new meeting invite guests, and if not, what one step makes it so. */
  private inviteSetup(): MeetingList['inviteSetup'] {
    if (this.targets().some((s) => s.kind !== 'local')) return 'ready';
    return this.relayConnected() ? 'allow' : 'connect';
  }

  /** Adds a meeting to the main account's calendar. */
  private async mainCreate(m: LocalMeetingCreate['meeting']): Promise<CreatedEvent> {
    try {
      const made = await insertGoogleEvent(
        this.d.http,
        await this.accessToken(),
        m,
        this.status().accountEmail ?? 'Google',
      );
      void this.refresh();
      return made;
    } catch (e) {
      if (e instanceof AccountError || e instanceof GoogleError)
        throw new LocalMeetingError(e.message);
      throw e;
    }
  }

  /** A source Relay can change events on. */
  private canWrite(sourceId: string): boolean {
    if (sourceId === GOOGLE_SOURCE_ID) return this.mainCanSave();
    return this.targets().some((s) => s.id === sourceId && s.kind !== 'local');
  }

  /** The account a Google source is read with: its event pages open in that account (`authuser`). */
  private sourceAccount(sourceId: string): string | null {
    if (sourceId === GOOGLE_SOURCE_ID) return this.status().accountEmail;
    return this.sources().find((s) => s.id === sourceId)?.account ?? null;
  }

  /**
   * The event's page, opened in the right Google account: with several signed in to the browser, a bare link opens
   * the first one, which says "Could not find the requested event".
   */
  private openLink(m: Pick<Meeting, 'htmlLink' | 'sourceKind' | 'sourceId'>): string | null {
    if (!m.htmlLink || m.sourceKind !== 'google') return m.htmlLink;
    return withAuthUser(m.htmlLink, this.sourceAccount(m.sourceId));
  }

  /** Where a meeting Relay reads lives, to change it: which account, calendar and event. */
  private locate(id: string) {
    const m = this.all().find((x) => x.id === id);
    if (!m)
      throw new LocalMeetingError(
        'That meeting is no longer on the calendar. Read now and try again.',
      );
    if (!m.organizer) {
      throw new LocalMeetingError(
        'Only the organizer can change this meeting. Ask them, or answer it in the calendar.',
      );
    }
    if (!this.canWrite(m.sourceId)) {
      throw new LocalMeetingError('Relay may not save to this calendar. Allow saving first.');
    }
    const eventId = m.id.slice(
      (m.sourceKind === 'microsoft' ? m.sourceId : m.calendarId).length + 1,
    );
    const calendarId =
      m.sourceId === GOOGLE_SOURCE_ID ? m.calendarId : m.calendarId.slice(m.sourceId.length + 1);
    return { m, eventId, calendarId };
  }

  /** Changes a meeting you organise on an account; its guests get the calendar's update. */
  async editAccountMeeting(e: AccountMeetingEdit): Promise<MeetingCreated> {
    const { m, eventId, calendarId } = this.locate(e.id);
    const where = { calendarId, eventId };
    try {
      let made: CreatedEvent;
      if (m.sourceId === GOOGLE_SOURCE_ID) {
        made = await patchGoogleEvent(
          this.d.http,
          await this.accessToken(),
          where,
          e,
          m,
          this.status().accountEmail ?? 'Google',
        );
        void this.refresh();
      } else if (m.sourceId.startsWith(ACCOUNT_SOURCE_PREFIX) && this.accounts) {
        made = await this.accounts.editEvent(
          m.sourceId.slice(ACCOUNT_SOURCE_PREFIX.length),
          where,
          e,
          m,
        );
      } else if (m.sourceId.startsWith(MS_SOURCE_PREFIX)) {
        made = await this.microsoft.editEvent(
          m.sourceId.slice(MS_SOURCE_PREFIX.length),
          eventId,
          e,
          m,
        );
      } else throw new LocalMeetingError('Relay cannot change meetings on this calendar.');
      this.noteInvited(e.guests.filter((g) => !m.guests.some((x) => x.email === g)));
      return {
        target: m.sourceId,
        ...made,
        htmlLink: made.htmlLink
          ? withAuthUser(made.htmlLink, this.sourceAccount(m.sourceId))
          : null,
      };
    } catch (err) {
      if (err instanceof AccountError || err instanceof GoogleError)
        throw new LocalMeetingError(err.message);
      throw err;
    }
  }

  /** Cancels a meeting you organise on an account; its guests get the cancellation. */
  async cancelAccountMeeting(id: string): Promise<void> {
    const { m, eventId, calendarId } = this.locate(id);
    const where = { calendarId, eventId };
    const notify = m.guests.length > 0;
    try {
      if (m.sourceId === GOOGLE_SOURCE_ID) {
        await deleteGoogleEvent(
          this.d.http,
          await this.accessToken(),
          where,
          notify,
          this.status().accountEmail ?? 'Google',
        );
        void this.refresh();
      } else if (m.sourceId.startsWith(ACCOUNT_SOURCE_PREFIX) && this.accounts) {
        await this.accounts.cancelEvent(
          m.sourceId.slice(ACCOUNT_SOURCE_PREFIX.length),
          where,
          notify,
        );
      } else if (m.sourceId.startsWith(MS_SOURCE_PREFIX)) {
        await this.microsoft.cancelEvent(
          m.sourceId.slice(MS_SOURCE_PREFIX.length),
          eventId,
          notify,
        );
      } else throw new LocalMeetingError('Relay cannot change meetings on this calendar.');
    } catch (err) {
      if (err instanceof AccountError || err instanceof GoogleError)
        throw new LocalMeetingError(err.message);
      throw err;
    }
  }

  /** Signed in with "Connect with Google", and the grant covers the calendar. */
  private relayConnected(): boolean {
    return (
      this.googleMode() !== 'token' &&
      !this.ownConnected() &&
      !!this.d.oauth?.hasGoogleFeature('calendar')
    );
  }

  private connected(): boolean {
    return this.ownConnected() || this.relayConnected();
  }

  // ───────────────────────────── settings ─────────────────────────────

  getConfig(): CalendarConfig {
    const parsed = CalendarConfigSchema.safeParse(this.d.config.getState(CONFIG) ?? {});
    return parsed.success ? parsed.data : CalendarConfigSchema.parse({});
  }

  status(): CalendarStatus {
    return {
      config: this.getConfig(),
      clientSecretSet: !!this.d.config.getSecret(CLIENT_SECRET),
      connected: this.connected(),
      accountEmail: this.relayConnected()
        ? (this.d.oauth?.connection('google').account ?? null)
        : (this.d.config.getState<{ email?: string }>(ACCOUNT)?.email ?? null),
      lastSyncAt: this.lastSyncAt,
      lastError: this.lastError,
      redirectUri: this.d.redirectUri,
      via: this.ownConnected() ? 'own' : this.relayConnected() ? 'relay' : null,
    };
  }

  /** Saves the settings. A different OAuth client cannot use the old refresh token, so that disconnects. */
  async saveConfig(input: CalendarConfigUpdate): Promise<CalendarStatus> {
    const before = this.getConfig();
    const { clientSecret, ...rest } = input;
    const next = CalendarConfigSchema.parse(rest);
    this.d.config.setState(CONFIG, next);
    if (clientSecret !== undefined) this.d.config.setSecret(CLIENT_SECRET, clientSecret);
    if (before.clientId !== next.clientId || clientSecret !== undefined) {
      if (this.connected()) await this.disconnect();
    } else {
      void this.refresh();
    }
    this.changed();
    return this.status();
  }

  // ───────────────────────────── OAuth ─────────────────────────────

  /** The Google consent URL to open. Needs a saved client id and secret. */
  beginConnect(): string {
    const cfg = this.getConfig();
    if (!cfg.clientId || !this.d.config.getSecret(CLIENT_SECRET)) {
      throw new OAuthStateError('Save the OAuth client ID and secret first.');
    }
    this.prunePending();
    const state = randomBytes(24).toString('base64url');
    const pkce = makePkce();
    this.pending.set(state, { verifier: pkce.verifier, at: this.now() });
    return authUrl({
      clientId: cfg.clientId,
      redirectUri: this.d.redirectUri,
      state,
      challenge: pkce.challenge,
    });
  }

  /** Google's redirect: checks the one-time `state`, trades the code for tokens and keeps the refresh token. */
  async completeConnect(code: string, state: string): Promise<{ email: string | null }> {
    this.prunePending();
    const p = this.pending.get(state);
    this.pending.delete(state);
    if (!p) throw new OAuthStateError('This sign-in link expired. Start again from Settings.');
    const cfg = this.getConfig();
    const clientSecret = this.d.config.getSecret(CLIENT_SECRET);
    if (!cfg.clientId || !clientSecret) throw new OAuthStateError('The OAuth client was removed.');
    const t = await exchangeCode(
      this.d.http,
      {
        clientId: cfg.clientId,
        clientSecret,
        code,
        verifier: p.verifier,
        redirectUri: this.d.redirectUri,
      },
      this.now(),
    );
    if (!t.refreshToken) {
      throw new GoogleError('Google did not hand out offline access. Try connecting again.');
    }
    this.d.config.setSecret(REFRESH_TOKEN, t.refreshToken);
    this.d.config.setState(ACCOUNT, t.email ? { email: t.email } : undefined);
    this.access = { token: t.accessToken, expiresAt: t.expiresAt };
    this.lastError = null;
    this.d.log.info('google calendar connected');
    await this.refresh();
    return { email: t.email ?? null };
  }

  /** Signs out. With "Connect with Google" that is the one Google sign-in, so Drive is signed out too. */
  async disconnect(): Promise<CalendarStatus> {
    if (this.relayConnected()) await this.d.oauth?.disconnect('google');
    const token = this.d.config.getSecret(REFRESH_TOKEN);
    this.d.config.setSecret(REFRESH_TOKEN, null);
    this.d.config.setState(ACCOUNT, undefined);
    this.access = undefined;
    this.meetings = [];
    this.clearHolidays();
    this.lastSyncAt = null;
    this.lastError = null;
    clearTimeout(this.startTimer);
    if (token) await revoke(this.d.http, token);
    this.changed();
    return this.status();
  }

  private prunePending(): void {
    const t = this.now();
    for (const [k, v] of this.pending) if (t - v.at > OAUTH_TTL_MS) this.pending.delete(k);
  }

  private async accessToken(): Promise<string> {
    if (this.relayConnected() && this.d.oauth) {
      try {
        return await this.d.oauth.accessToken('google');
      } catch (e) {
        if (e instanceof OAuthError) throw new GoogleError(e.message, e.revoked);
        throw e;
      }
    }
    if (this.access && this.access.expiresAt > this.now()) return this.access.token;
    const refreshToken = this.d.config.getSecret(REFRESH_TOKEN);
    const clientSecret = this.d.config.getSecret(CLIENT_SECRET);
    const { clientId } = this.getConfig();
    if (!refreshToken || !clientSecret || !clientId) throw new GoogleError('Not connected.');
    try {
      const t = await refreshAccess(
        this.d.http,
        { clientId, clientSecret, refreshToken },
        this.now(),
      );
      this.access = { token: t.accessToken, expiresAt: t.expiresAt };
      return t.accessToken;
    } catch (e) {
      // Revoked at Google (or the client was deleted there): forget the token so the card says "Connect".
      if (e instanceof GoogleError && e.revoked) {
        this.d.config.setSecret(REFRESH_TOKEN, null);
        this.d.config.setState(ACCOUNT, undefined);
      }
      throw e;
    }
  }

  /** The account's calendars, for the Calendars checklist. Empty when not connected. */
  async calendars(): Promise<CalendarListResult> {
    if (!this.connected()) return { calendars: [], needsConsent: false };
    return listCalendars(this.d.http, await this.accessToken());
  }

  // ───────────────────────────── meetings ─────────────────────────────

  /** Re-reads the calendar(s) now. One read at a time; a second call waits for the one in flight. */
  refresh(): Promise<void> {
    this.inFlight ??= this.read().finally(() => (this.inFlight = undefined));
    return this.inFlight;
  }

  private async read(): Promise<void> {
    if (!this.enabled() || !this.connected()) {
      if (this.meetings.length > 0) {
        this.meetings = [];
        this.changed();
      }
      this.clearHolidays();
      // Feeds still alert without Google.
      if (this.enabled()) {
        this.notifyStarted();
        this.remindKey();
        this.scheduleNextStart();
      }
      return;
    }
    const t = this.now();
    try {
      const token = await this.accessToken();
      const cfg = this.getConfig();
      const holidayIds = cfg.calendarIds.filter(isHolidayCalendar);
      const range = this.readWindow();
      const lists = await Promise.all(
        cfg.calendarIds
          .filter((id) => !isHolidayCalendar(id))
          .map((calendarId) =>
            listEvents(this.d.http, { accessToken: token, calendarId, ...range }),
          ),
      );
      const next = lists
        .flatMap((l) => l.meetings)
        .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
      // A holiday calendar that fails to read keeps the last copy; meetings still update.
      await this.readHolidays(token, holidayIds, t).catch((e: unknown) =>
        this.d.log.warn({ err: (e as Error).name }, 'holiday calendar read failed'),
      );
      const moved = JSON.stringify(next) !== JSON.stringify(this.meetings);
      const hadError = this.lastError !== null;
      this.meetings = next;
      this.lastSyncAt = t;
      this.lastError = null;
      if (moved || hadError) this.changed();
    } catch (e) {
      // An expired access token is retried once with a fresh one on the next tick.
      if (e instanceof GoogleError && e.message === 'Google sign-in expired.') {
        this.access = undefined;
        if (this.relayConnected()) void this.d.oauth?.invalidate('google');
      }
      const msg = e instanceof GoogleError ? e.message : 'Google Calendar could not be reached.';
      if (msg !== this.lastError) {
        this.lastError = msg;
        this.changed();
      }
      this.d.log.warn({ err: (e as Error).name }, 'calendar read failed');
    }
    this.notifyStarted();
    this.remindKey();
    this.scheduleNextStart();
  }

  private dismissedMap(): Record<string, number> {
    return this.d.config.getState<Record<string, number>>(DISMISSED) ?? {};
  }

  /** Your marks (joined / here / ended), without the ones whose meeting is over. */
  private presenceMap(): Record<string, PresenceMark> {
    const raw = this.d.config.getState<Record<string, PresenceMark>>(PRESENCE) ?? {};
    const t = this.now();
    const out: Record<string, PresenceMark> = {};
    for (const [id, p] of Object.entries(raw)) {
      if (p && MeetingPresenceSchema.safeParse(p.status).success && p.end > t) out[id] = p;
    }
    return out;
  }

  /** The alert and the start push leave a meeting alone once it is dismissed or marked. */
  private quiet(
    id: string,
    dismissed: Record<string, number>,
    presence: Record<string, PresenceMark>,
  ) {
    return dismissed[id] !== undefined || presence[id] !== undefined;
  }

  private marks(): PriorityMarks {
    const parsed = PriorityMarksSchema.safeParse(this.d.config.getState(CALENDAR_MARKS_KEY) ?? {});
    return parsed.success ? parsed.data : {};
  }

  private withPriority(m: Raw, cfg: CalendarConfig, marks: PriorityMarks) {
    return { ...m, ...resolvePriority(m, cfg.priorityRules, marks) };
  }

  list(): MeetingList {
    const t = this.now();
    const cfg = this.getConfig();
    const dismissed = this.dismissedMap();
    const presence = this.presenceMap();
    const marks = this.marks();
    const on = this.enabled();
    const until = t + cfg.lookAheadDays * DAY_MS;
    const shape = (m: Raw): Meeting => ({
      ...this.withPriority(m, cfg, marks),
      htmlLink: this.openLink(m),
      editable: m.sourceKind === 'local' || (m.organizer && this.canWrite(m.sourceId)),
      dismissed: dismissed[m.id] !== undefined,
      presence: presence[m.id] ? { status: presence[m.id]!.status, at: presence[m.id]!.at } : null,
    });
    const all = on ? this.all() : [];
    return {
      meetings: all.filter((m) => m.end > t && m.start < until).map(shape),
      // Ended in the last hours (not all-day): still open for a follow-up.
      ended: all
        .filter((m) => m.end <= t && m.end > t - LOOK_BACK_MS && m.end - m.start < 20 * 3_600_000)
        .sort((a, b) => b.end - a.end)
        .slice(0, ENDED_MAX)
        .map(shape),
      connected: this.connected(),
      sources: this.sources(),
      targets: this.targets(),
      inviteSetup: this.inviteSetup(),
      leadSeconds: cfg.leadSeconds,
      lookAheadDays: cfg.lookAheadDays,
      keyLeadSeconds: cfg.keyLeadSeconds,
      holidays: on
        ? this.holidays().filter((h) => h.date >= localDate(t) && h.date < localDate(until))
        : [],
      now: t,
    };
  }

  // ───────────────────────────── holidays ─────────────────────────────

  /**
   * Public holidays of the holiday calendars (Settings > Google > Calendars), from 1 January of last year to
   * `HOLIDAY_AHEAD_DAYS` ahead. Empty when off, signed out or none is picked.
   */
  holidays(): Holiday[] {
    if (!this.enabled() || !this.connected()) return [];
    const ids = this.getConfig().calendarIds.filter(isHolidayCalendar);
    const stored = this.storedHolidays();
    if (!stored || ids.length === 0) return [];
    return stored.list.filter((h) => ids.includes(h.calendarId));
  }

  private storedHolidays(): StoredHolidays | undefined {
    return this.d.config.getState<StoredHolidays>(HOLIDAYS);
  }

  /** Re-reads the holiday calendars when the stored copy is stale or was read from other calendars. */
  private async readHolidays(token: string, ids: string[], t: number): Promise<void> {
    const stored = this.storedHolidays();
    const sameIds = !!stored && [...stored.ids].sort().join() === [...ids].sort().join();
    if (sameIds && t - stored.at < HOLIDAY_REFRESH_MS) return;
    if (ids.length === 0) {
      this.clearHolidays();
      return;
    }
    const year = new Date(t).getFullYear();
    const from = new Date(year - 1, 0, 1).getTime();
    const lists = await Promise.all(
      ids.map((calendarId) =>
        listEvents(this.d.http, {
          accessToken: token,
          calendarId,
          from,
          to: t + HOLIDAY_AHEAD_DAYS * DAY_MS,
        }),
      ),
    );
    const list = dedupeHolidays(lists.flatMap((l) => l.holidays));
    const moved = JSON.stringify(list) !== JSON.stringify(stored?.list ?? []);
    this.d.config.setState(HOLIDAYS, { at: t, ids, list } satisfies StoredHolidays);
    if (moved || !sameIds) this.changed();
  }

  private clearHolidays(): void {
    if (!this.storedHolidays()) return;
    this.d.config.setState(HOLIDAYS, undefined);
    this.changed();
  }

  /** Replaces every hand-set priority (a config import). */
  replaceMarks(marks: PriorityMarks): void {
    this.d.config.setState(CALENDAR_MARKS_KEY, marks);
    this.changed();
  }

  /** Sets (or with `level: null` clears) a hand-set priority. Needs no meeting in memory. */
  setPriority(body: MeetingPriorityBody): MeetingList {
    const marks = { ...this.marks() };
    const key =
      body.scope === 'series' && body.seriesId
        ? markKeySeries(body.calendarId, body.seriesId)
        : markKeyOne(body.id);
    // A series choice replaces any one-off mark on this occurrence, so what was picked is what shows.
    if (body.scope === 'series') delete marks[markKeyOne(body.id)];
    delete marks[key];
    if (body.level !== null) marks[key] = body.level;
    // Bounded: past MAX_MARKS the oldest marks go (keys keep insertion order). A meeting outside today's read range
    // may come back into it, so marks are never dropped just for not being in memory.
    const keys = Object.keys(marks);
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_MARKS))) delete marks[k];
    this.d.config.setState(CALENDAR_MARKS_KEY, marks);
    this.changed();
    return this.list();
  }

  /** Hides a meeting from the alert (Join counts as dismissing it). Kept until the meeting is over. */
  dismiss(id: string, dismissed = true): MeetingList {
    const t = this.now();
    const m = this.all().find((x) => x.id === id);
    const map = Object.fromEntries(
      Object.entries(this.dismissedMap()).filter(([, end]) => end > t),
    );
    if (dismissed && m) map[id] = m.end;
    if (!dismissed) delete map[id];
    this.d.config.setState(DISMISSED, map);
    this.changed();
    return this.list();
  }

  /**
   * Marks what happened (joined, in the room, ended), or with `null` clears it. Kept until the meeting is over; the
   * alert and the start push leave a marked meeting alone. Local only: nothing is written to Google.
   */
  setPresence(body: MeetingPresenceBody): MeetingList {
    const t = this.now();
    const m = this.all().find((x) => x.id === body.id);
    const map = this.presenceMap();
    if (body.status === null) delete map[body.id];
    else if (m) map[body.id] = { status: body.status, at: t, end: m.end };
    this.d.config.setState(PRESENCE, map);
    this.changed();
    return this.list();
  }

  // ───────────────────────────── start notifications ─────────────────────────────

  private notifyStarted(): void {
    if (!this.d.notifier || !this.enabled()) return;
    const t = this.now();
    const dismissed = this.dismissedMap();
    const presence = this.presenceMap();
    for (const m of this.all()) {
      if (m.start > t || m.end <= t || t - m.start > NOTIFY_GRACE_MS) continue;
      const key = `meeting:${m.id}:${m.start}`;
      if (this.quiet(m.id, dismissed, presence) || this.notified.has(key)) continue;
      this.notified.add(key);
      this.d.notifier.notifyCockpit({
        event: 'meetingStarted',
        key,
        ttlMs: Math.max(60_000, m.end - t),
        title: `Meeting now: ${m.title}`,
        body: m.joinUrl
          ? 'It has started. Open Relay to join from the alert.'
          : 'It has started. Open Relay to see it.',
        url: '/',
        tag: `meeting-${m.start}`,
        repoId: null,
        subject: null,
        say: { name: m.title.slice(0, 200) },
      });
    }
    if (this.notified.size > 500) this.notified.clear();
  }

  /** A push the day before each Key meeting. The poll runs once a minute, inside the grace window. */
  private remindKey(): void {
    if (!this.d.notifier || !this.enabled()) return;
    const t = this.now();
    const cfg = this.getConfig();
    const marks = this.marks();
    const presence = this.presenceMap();
    const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
    for (const raw of this.all()) {
      const at = raw.start - REMIND_BEFORE_MS;
      if (t < at || t - at > NOTIFY_GRACE_MS) continue;
      if (presence[raw.id]?.status === 'ended') continue;
      const m = this.withPriority(raw, cfg, marks);
      if (m.priority !== 'key') continue;
      const key = `meeting-tomorrow:${m.id}:${m.start}`;
      if (this.notified.has(key)) continue;
      this.notified.add(key);
      this.d.notifier.notifyCockpit({
        event: 'meetingTomorrow',
        key,
        ttlMs: REMIND_BEFORE_MS,
        title: `Tomorrow ${timeFmt.format(m.start)} · ${m.title}`,
        body: m.priorityReason ? `Key meeting. ${m.priorityReason}.` : 'Key meeting.',
        url: '/meetings',
        tag: `meeting-tomorrow-${m.start}`,
        repoId: null,
        subject: null,
      });
    }
  }

  /** The poll runs once a minute; a timer at the next start makes the push (and the alert) arrive on the second. */
  private scheduleNextStart(): void {
    clearTimeout(this.startTimer);
    this.startTimer = undefined;
    if (this.stopped) return;
    const t = this.now();
    const next = this.all().find((m) => m.start > t);
    if (!next || next.start - t > CALENDAR_POLL_MS * 2) return;
    this.startTimer = setTimeout(
      () => {
        this.startTimer = undefined;
        this.notifyStarted();
        this.changed();
        this.scheduleNextStart();
      },
      next.start - t + 250,
    );
  }

  private changed(): void {
    this.d.bus.emit({ type: 'calendar.changed' });
  }
}

/** Sorted by date; the same holiday from two calendars (say, two languages of one region) is kept once. */
/** `YYYY-MM-DD` of `ms` in the server's time zone (holiday dates have none). */
function localDate(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function dedupeHolidays(list: Holiday[]): Holiday[] {
  const seen = new Set<string>();
  return [...list]
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .filter((h) => {
      const k = `${h.date}|${h.title.toLowerCase()}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}
