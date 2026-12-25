import { createHash, randomBytes } from 'node:crypto';
import {
  CALENDAR_MAX_ACCOUNTS,
  MEETING_GUESTS_MAX,
  safeExternalUrl,
  type CalendarAccount,
  type CalendarAccountUpdate,
  type CalendarListResult,
  type AccountMeetingEdit,
  type CalendarSource,
  type LocalMeetingInput,
  type Meeting,
  type MeetLinkMaker,
} from '@relay/shared';
import type { ConfigStore } from '../../config/store';
import type { Logger } from '../../util/logger';
import type { HttpClient } from '../httpClient';
import {
  AccountError,
  guestsChanged,
  type CreatedEvent,
  type MeetingBefore,
} from './googleAccounts';
import { meetingLinkIn, modeOf, placeOf, providerOf, type RawMeeting } from './googleCalendar';
import { parseGraphSchedule, type GuestBusy } from './findTime';
import { validZone, wallAt } from './zoned';

/**
 * Outlook / Microsoft 365 calendars through Microsoft Graph, for a school or work account (often where an LMS puts the
 * class schedule). Each account signs in on its own with the app registered in `.env` (`MICROSOFT_OAUTH_CLIENT_ID`,
 * a public client with PKCE, tenant `common` unless set). Read every 2 minutes; one signed in with "save meetings"
 * takes new meetings from Relay.
 *   state.calendar.msAccounts           [{ id, email, calendarIds, writable, color }]
 *   secret.calendar.ms.<id>             { refreshToken, accessToken, expiresAt, scopes } (encrypted)
 * A school tenant may need its admin to allow the app; the iCal link (Calendar feeds) is the way around that.
 */

const KEY = 'calendar.msAccounts';
const tokenKey = (id: string) => `calendar.ms.${id}`;
export const MS_SOURCE_PREFIX = 'microsoft:';
const GRAPH = 'https://graph.microsoft.com/v1.0';
const POLL_MS = 2 * 60_000;
const PENDING_TTL_MS = 10 * 60_000;
const READ_SCOPES = ['openid', 'email', 'offline_access', 'User.Read', 'Calendars.Read'];
const WRITE_SCOPE = 'Calendars.ReadWrite';
/** Teams meeting links without a calendar event (`/me/onlineMeetings`). Work or school accounts only. */
const MEET_SCOPE = 'OnlineMeetings.ReadWrite';
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** IANA names Graph takes for a new event (its "additional time zones"); any other zone is sent as UTC. */
const GRAPH_IANA = new Set([
  'Pacific/Honolulu',
  'America/Anchorage',
  'America/Los_Angeles',
  'America/Phoenix',
  'America/Denver',
  'America/Chicago',
  'America/Mexico_City',
  'America/Bogota',
  'America/New_York',
  'America/Halifax',
  'America/Santiago',
  'America/Sao_Paulo',
  'America/Argentina/Buenos_Aires',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Paris',
  'Europe/Warsaw',
  'Europe/Bucharest',
  'Europe/Istanbul',
  'Europe/Moscow',
  'Africa/Cairo',
  'Africa/Johannesburg',
  'Africa/Lagos',
  'Africa/Nairobi',
  'Asia/Jerusalem',
  'Asia/Riyadh',
  'Asia/Tehran',
  'Asia/Dubai',
  'Asia/Karachi',
  'Asia/Kolkata',
  'Asia/Dhaka',
  'Asia/Bangkok',
  'Asia/Shanghai',
  'Asia/Singapore',
  'Asia/Taipei',
  'Asia/Tokyo',
  'Asia/Seoul',
  'Australia/Perth',
  'Australia/Adelaide',
  'Australia/Brisbane',
  'Australia/Sydney',
  'Pacific/Auckland',
]);

/** Zones Graph only knows by their Windows name (same offset, no DST). */
const GRAPH_WINDOWS: Record<string, string> = {
  'Asia/Jakarta': 'SE Asia Standard Time',
  'Asia/Pontianak': 'SE Asia Standard Time',
  'Asia/Ho_Chi_Minh': 'SE Asia Standard Time',
  'Asia/Makassar': 'Singapore Standard Time',
  'Asia/Kuala_Lumpur': 'Singapore Standard Time',
  'Asia/Manila': 'Singapore Standard Time',
  'Asia/Jayapura': 'Tokyo Standard Time',
};

export interface MicrosoftClient {
  clientId: string;
  clientSecret?: string;
  tenant: string;
  redirectUri: string;
}

interface StoredAccount {
  id: string;
  email: string | null;
  calendarIds: string[];
  writable: boolean;
  color: string | null;
}

interface Tokens {
  refreshToken: string;
  accessToken: string;
  expiresAt: number | null;
  scopes: string[];
}

interface Run {
  meetings: RawMeeting[];
  lastSyncAt: number | null;
  lastError: string | null;
}

const rec = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const pad = (n: number) => String(n).padStart(2, '0');

/** A Graph `dateTimeTimeZone` read without `Prefer: outlook.timezone`: UTC, written without the `Z`. */
function utcOf(v: unknown): number {
  const s = str(rec(v).dateTime);
  if (!s) return NaN;
  return Date.parse(/[zZ]|[+-]\d{2}:\d{2}$/.test(s) ? s : `${s}Z`);
}

/** One `calendarView` item -> a meeting, or null for all-day, cancelled, free or declined ones. Pure. */
/** Graph attendees (and the organizer, when it is someone else) -> guests, rooms left out. Pure. */
export function graphGuests(
  attendees: unknown,
  organizer: unknown,
): Pick<Meeting, 'guests' | 'guestCount'> {
  const list = Array.isArray(attendees) ? attendees.map(rec) : [];
  const org = rec(rec(organizer).emailAddress);
  const people = [
    ...(str(org.address) && !list.some((a) => str(rec(a.emailAddress).address) === str(org.address))
      ? [{ emailAddress: org, status: { response: 'organizer' } } as Record<string, unknown>]
      : []),
    ...list.filter((a) => a.type !== 'resource'),
  ].filter((a) => typeof rec(a.emailAddress).address === 'string');
  const guests = people.slice(0, MEETING_GUESTS_MAX).map((a) => {
    const e = rec(a.emailAddress);
    const r = str(rec(a.status).response);
    return {
      email: String(e.address).toLowerCase().slice(0, 254),
      name: str(e.name)?.slice(0, 200) ?? null,
      response:
        r === 'accepted' || r === 'organizer'
          ? ('accepted' as const)
          : r === 'tentativelyAccepted'
            ? ('tentative' as const)
            : r === 'declined'
              ? ('declined' as const)
              : r === 'notResponded'
                ? ('needsAction' as const)
                : ('none' as const),
    };
  });
  return { guests, guestCount: people.length };
}

export function graphToMeeting(
  sourceId: string,
  calendarId: string,
  raw: unknown,
): RawMeeting | null {
  const ev = rec(raw);
  const id = str(ev.id);
  if (!id || ev.isAllDay === true || ev.isCancelled === true || ev.showAs === 'free') return null;
  const response = str(rec(ev.responseStatus).response);
  if (response === 'declined') return null;
  const start = utcOf(ev.start);
  const end = utcOf(ev.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const location = str(rec(ev.location).displayName);
  const joinUrl = meetingLinkIn(
    str(rec(ev.onlineMeeting).joinUrl),
    ev.onlineMeetingUrl,
    location,
    str(ev.bodyPreview),
  );
  const place = placeOf(location);
  let r: Meeting['response'] = 'none';
  if (response === 'accepted') r = 'accepted';
  else if (response === 'tentativelyAccepted') r = 'tentative';
  else if (response === 'notResponded') r = 'needsAction';
  return {
    id: `${sourceId}|${id}`.slice(0, 600),
    sourceId,
    sourceKind: 'microsoft',
    title: (str(ev.subject) ?? '(No title)').slice(0, 300),
    start,
    end,
    joinUrl,
    mode: modeOf(joinUrl, place),
    place,
    provider: providerOf(joinUrl),
    ...graphGuests(ev.attendees, ev.organizer),
    organizer: ev.isOrganizer === true,
    htmlLink: safeExternalUrl(ev.webLink),
    calendarId: `${sourceId}|${calendarId}`.slice(0, 255),
    seriesId: str(ev.seriesMasterId)?.slice(0, 400) ?? null,
    response: r,
  };
}

/** A meeting typed in Relay -> a Graph event body. Zones Graph does not know go as UTC, weekdays shifted to match. */
export function graphEventBody(m: LocalMeetingInput): Record<string, unknown> {
  const known =
    validZone(m.timeZone) && (GRAPH_IANA.has(m.timeZone) || !!GRAPH_WINDOWS[m.timeZone]);
  // Wall time is computed in `tz`; Graph gets `zoneName` (a Windows name for the few it only knows that way).
  const tz = known ? m.timeZone : 'UTC';
  const zoneName = GRAPH_WINDOWS[tz] ?? tz;
  const local = (t: number) => {
    const w = wallAt(t, tz);
    return `${w.year}-${pad(w.month)}-${pad(w.day)}T${pad(w.hour)}:${pad(w.minute)}:${pad(w.second)}`;
  };
  // A Teams link made with the event replaces a typed one.
  const joinUrl = m.conference === 'teams' ? null : m.joinUrl;
  const notes = [m.notes, joinUrl ? `Join: ${joinUrl}` : null].filter(Boolean).join('\n\n');
  const body: Record<string, unknown> = {
    subject: m.title,
    start: { dateTime: local(m.start), timeZone: zoneName },
    end: { dateTime: local(m.end), timeZone: zoneName },
    ...(m.guests?.length
      ? {
          attendees: m.guests.map((address) => ({
            emailAddress: { address },
            type: 'required',
          })),
        }
      : {}),
    ...(m.conference === 'teams'
      ? { isOnlineMeeting: true, onlineMeetingProvider: 'teamsForBusiness' }
      : {}),
    ...(m.place || joinUrl ? { location: { displayName: m.place ?? joinUrl } } : {}),
    ...(notes ? { body: { contentType: 'text', content: notes } } : {}),
  };
  if (m.repeat) {
    const own = validZone(m.timeZone) ? m.timeZone : 'UTC';
    const shift = (wallAt(m.start, tz).weekday - wallAt(m.start, own).weekday + 7) % 7;
    const w = wallAt(m.start, tz);
    body.recurrence = {
      pattern: {
        type: 'weekly',
        interval: 1,
        daysOfWeek: m.repeat.weekdays.map((d) => DAYS[(d + shift) % 7]),
      },
      range: {
        type: 'endDate',
        startDate: `${w.year}-${pad(w.month)}-${pad(w.day)}`,
        endDate: m.repeat.until,
      },
    };
  }
  return body;
}

export class MicrosoftAccounts {
  private readonly runs = new Map<string, Run>();
  private readonly pending = new Map<string, { verifier: string; at: number }>();
  private timer: NodeJS.Timeout | undefined;
  private inFlight: Promise<void> | undefined;

  constructor(
    private readonly d: {
      config: Pick<ConfigStore, 'getState' | 'setState' | 'getSecret' | 'setSecret'>;
      http: HttpClient;
      log: Logger;
      client: MicrosoftClient | undefined;
      enabled: () => boolean;
      window: () => { from: number; to: number };
      onChange: () => void;
      now: () => number;
    },
  ) {}

  /** Set up in `.env`. */
  available(): boolean {
    return !!this.d.client;
  }

  redirectUri(): string | null {
    return this.d.client?.redirectUri ?? null;
  }

  start(): void {
    if (this.timer) return;
    const tick = () => {
      void this.refresh().finally(() => {
        if (this.timer) this.timer = setTimeout(tick, POLL_MS);
      });
    };
    this.timer = setTimeout(tick, 5_000);
  }

  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private stored(): StoredAccount[] {
    const raw = this.d.config.getState<StoredAccount[]>(KEY);
    return Array.isArray(raw) ? raw.filter((a) => a && typeof a.id === 'string') : [];
  }

  private save(list: StoredAccount[]): void {
    this.d.config.setState(KEY, list);
  }

  private tokens(id: string): Tokens | undefined {
    const raw = this.d.config.getSecret(tokenKey(id));
    if (!raw) return undefined;
    try {
      return JSON.parse(raw) as Tokens;
    } catch {
      return undefined;
    }
  }

  has(id: string): boolean {
    return this.stored().some((a) => a.id === id);
  }

  list(): CalendarAccount[] {
    return this.stored().map((a) => {
      const run = this.runs.get(a.id);
      return {
        id: a.id,
        provider: 'microsoft',
        email: a.email,
        calendarIds: a.calendarIds,
        writable: a.writable,
        canMeet: this.canMeet(a.id),
        color: a.color,
        lastSyncAt: run?.lastSyncAt ?? null,
        lastError: run?.lastError ?? null,
        meetingCount: run?.meetings.length ?? 0,
      };
    });
  }

  sources(): CalendarSource[] {
    return this.stored().map((a) => ({
      id: `${MS_SOURCE_PREFIX}${a.id}`,
      kind: 'microsoft',
      label: null,
      account: a.email,
      color: a.color,
      writable: a.writable,
    }));
  }

  meetings(): RawMeeting[] {
    if (!this.d.enabled()) return [];
    const ids = new Set(this.stored().map((a) => a.id));
    return [...this.runs.entries()].filter(([id]) => ids.has(id)).flatMap(([, r]) => r.meetings);
  }

  // ───────────────────────────── sign-in ─────────────────────────────

  private base(): string {
    const c = this.d.client!;
    return `https://login.microsoftonline.com/${encodeURIComponent(c.tenant)}/oauth2/v2.0`;
  }

  /** The sign-in granted the Teams meeting scope. */
  private canMeet(id: string): boolean {
    return (
      this.tokens(id)?.scopes.some((s) => s.toLowerCase().endsWith('onlinemeetings.readwrite')) ??
      false
    );
  }

  /** Each account as a Teams link maker; one without the scope is listed not ready (for "Allow"). */
  makers(): MeetLinkMaker[] {
    return this.stored().map((a) => ({
      id: `${MS_SOURCE_PREFIX}${a.id}`,
      provider: 'teams',
      account: a.email,
      ready: this.canMeet(a.id),
      accountId: a.id,
    }));
  }

  /** A token for `/me/onlineMeetings`, when the account allowed it. */
  async meetToken(id: string): Promise<string> {
    if (!this.has(id)) throw new AccountError('That account is gone.');
    if (!this.canMeet(id)) throw new AccountError('Allow this account to make Teams links first.');
    return this.accessToken(id);
  }

  /**
   * The sign-in page. Signing an account in again asks for everything it had (Microsoft hands out only the scopes
   * asked for), plus what is being allowed now.
   */
  begin(o: { write: boolean; meet?: boolean; accountId?: string | undefined }): string {
    const c = this.d.client;
    if (!c) {
      throw new AccountError(
        'Microsoft sign-in is not set up yet: set MICROSOFT_OAUTH_CLIENT_ID in .env (see docs/CONNECT.md).',
      );
    }
    const a = o.accountId ? this.stored().find((x) => x.id === o.accountId) : undefined;
    if (!a && this.stored().length >= CALENDAR_MAX_ACCOUNTS) {
      throw new AccountError(`At most ${CALENDAR_MAX_ACCOUNTS} Microsoft accounts.`);
    }
    const t = this.d.now();
    for (const [k, v] of this.pending) if (t - v.at > PENDING_TTL_MS) this.pending.delete(k);
    const state = randomBytes(24).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    this.pending.set(state, { verifier, at: t });
    const write = o.write || !!a?.writable;
    const meet = !!o.meet || (a ? this.canMeet(a.id) : false);
    const q = new URLSearchParams({
      client_id: c.clientId,
      response_type: 'code',
      redirect_uri: c.redirectUri,
      response_mode: 'query',
      scope: [...READ_SCOPES, ...(write ? [WRITE_SCOPE] : []), ...(meet ? [MEET_SCOPE] : [])].join(
        ' ',
      ),
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      prompt: 'select_account',
      ...(a?.email ? { login_hint: a.email } : {}),
    });
    return `${this.base()}/authorize?${q.toString()}`;
  }

  private async tokenCall(grant: Record<string, string>): Promise<Tokens> {
    const c = this.d.client;
    if (!c) throw new AccountError('Microsoft sign-in is not set up.');
    const form: Record<string, string> = { ...grant, client_id: c.clientId };
    if (c.clientSecret) form.client_secret = c.clientSecret;
    const res = await this.d.http.send({
      method: 'POST',
      url: `${this.base()}/token`,
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams(form).toString(),
      maxRetries: 0,
    });
    const j = rec(res.json);
    const accessToken = str(j.access_token);
    const refreshToken = str(j.refresh_token) ?? grant.refresh_token;
    if (res.status === 200 && accessToken && refreshToken) {
      const secs = typeof j.expires_in === 'number' ? j.expires_in : null;
      return {
        accessToken,
        refreshToken,
        expiresAt: secs === null ? null : this.d.now() + Math.max(60, secs - 60) * 1000,
        scopes: (str(j.scope) ?? '').split(/\s+/).filter(Boolean),
      };
    }
    const err = str(j.error);
    if (err === 'invalid_grant')
      throw new AccountError('Microsoft no longer accepts this sign-in. Sign in again.');
    if (err === 'consent_required' || err === 'interaction_required') {
      throw new AccountError(
        'Your organisation must allow Relay first. Ask its admin, or use the iCal link instead.',
      );
    }
    if (err === 'invalid_client' || err === 'unauthorized_client') {
      throw new AccountError(
        "Microsoft rejected Relay's app. Check MICROSOFT_OAUTH_CLIENT_ID in .env.",
      );
    }
    throw new AccountError(`Microsoft sign-in failed (${err ?? `HTTP ${res.status}`}).`);
  }

  /** Microsoft's redirect: checks the one-time `state`, trades the code, keeps the account. */
  async finish(code: string, state: string): Promise<{ account: string | null }> {
    const p = this.pending.get(state);
    this.pending.delete(state);
    if (!p || this.d.now() - p.at > PENDING_TTL_MS) {
      throw new AccountError('This sign-in link expired. Start again from Settings.');
    }
    const c = this.d.client!;
    const tokens = await this.tokenCall({
      grant_type: 'authorization_code',
      code,
      redirect_uri: c.redirectUri,
      code_verifier: p.verifier,
    });
    const me = await this.d.http.send({
      url: `${GRAPH}/me?$select=mail,userPrincipalName`,
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    const email = str(rec(me.json).mail) ?? str(rec(me.json).userPrincipalName) ?? null;
    const list = this.stored();
    const same = list.find((a) => !!email && a.email?.toLowerCase() === email.toLowerCase());
    if (!same && list.length >= CALENDAR_MAX_ACCOUNTS) {
      throw new AccountError(`At most ${CALENDAR_MAX_ACCOUNTS} Microsoft accounts.`);
    }
    const id = same?.id ?? randomBytes(6).toString('hex');
    this.d.config.setSecret(tokenKey(id), JSON.stringify(tokens));
    const writable = tokens.scopes.some((s) => s.toLowerCase().endsWith('calendars.readwrite'));
    if (same) {
      same.writable = writable || same.writable;
      this.save(list);
    } else {
      this.save([...list, { id, email, calendarIds: ['primary'], writable, color: null }]);
    }
    this.d.log.info('microsoft calendar account connected');
    this.d.onChange();
    void this.refresh();
    return { account: email };
  }

  update(id: string, patch: CalendarAccountUpdate): CalendarAccount[] {
    const list = this.stored();
    const a = list.find((x) => x.id === id);
    if (!a) throw new AccountError('That account is gone.');
    if (patch.calendarIds) a.calendarIds = [...new Set(patch.calendarIds)];
    if (patch.color !== undefined) a.color = patch.color;
    this.save(list);
    void this.refresh();
    this.d.onChange();
    return this.list();
  }

  /** Forgets it. Microsoft has no token revoke endpoint for this flow: the refresh token just stops being used. */
  remove(id: string): CalendarAccount[] {
    this.save(this.stored().filter((a) => a.id !== id));
    this.d.config.setSecret(tokenKey(id), null);
    this.runs.delete(id);
    this.d.onChange();
    return this.list();
  }

  private async accessToken(id: string): Promise<string> {
    const t = this.tokens(id);
    if (!t) throw new AccountError('Sign this account in again.');
    if (t.expiresAt !== null && t.expiresAt > this.d.now()) return t.accessToken;
    const next = await this.tokenCall({
      grant_type: 'refresh_token',
      refresh_token: t.refreshToken,
    });
    const kept: Tokens = { ...next, scopes: next.scopes.length ? next.scopes : t.scopes };
    this.d.config.setSecret(tokenKey(id), JSON.stringify(kept));
    return kept.accessToken;
  }

  /**
   * When these people are busy, read through each signed-in account in turn (`getSchedule`, which the calendar read
   * permission covers; work and school accounts only). Guests no account could read stay out of the answer.
   */
  async schedule(emails: string[], range: { from: number; to: number }): Promise<GuestBusy[]> {
    const out: GuestBusy[] = [];
    let left = emails;
    for (const a of this.stored()) {
      if (left.length === 0) break;
      try {
        const res = await this.d.http.send({
          method: 'POST',
          url: `${GRAPH}/me/calendar/getSchedule`,
          headers: {
            authorization: `Bearer ${await this.accessToken(a.id)}`,
            prefer: 'outlook.timezone="UTC"',
          },
          body: {
            schedules: left,
            startTime: {
              dateTime: new Date(range.from).toISOString().slice(0, 19),
              timeZone: 'UTC',
            },
            endTime: { dateTime: new Date(range.to).toISOString().slice(0, 19), timeZone: 'UTC' },
            availabilityViewInterval: 15,
          },
        });
        if (res.status !== 200) continue;
        const got = parseGraphSchedule(res.json, left, a.email ?? 'Microsoft');
        out.push(got);
        left = got.guests.filter((g) => g.state !== 'checked').map((g) => g.email);
      } catch (e) {
        this.d.log.debug({ err: (e as Error).message }, 'microsoft schedule failed');
      }
    }
    return out;
  }

  private async graph(id: string, url: string): Promise<Record<string, unknown>> {
    const res = await this.d.http.send({
      url,
      headers: { authorization: `Bearer ${await this.accessToken(id)}` },
    });
    if (res.status === 401 || res.status === 403) {
      throw new AccountError('Microsoft refused the calendar. Sign this account in again.');
    }
    if (res.status !== 200) throw new AccountError(`Microsoft Graph answered HTTP ${res.status}.`);
    return rec(res.json);
  }

  async calendars(id: string): Promise<CalendarListResult> {
    const j = await this.graph(
      id,
      `${GRAPH}/me/calendars?$top=50&$select=id,name,hexColor,isDefaultCalendar,canEdit`,
    );
    const items = Array.isArray(j.value) ? j.value.map(rec) : [];
    return {
      needsConsent: false,
      calendars: items.flatMap((c) => {
        const cid = str(c.id);
        if (!cid) return [];
        const color = str(c.hexColor);
        return [
          {
            id: cid,
            summary: str(c.name) ?? cid,
            primary: c.isDefaultCalendar === true,
            color: color && /^#[0-9a-f]{6}$/i.test(color) ? color : null,
            accessRole: c.canEdit === true ? 'writer' : 'reader',
          },
        ];
      }),
    };
  }

  refresh(): Promise<void> {
    this.inFlight ??= this.readAll().finally(() => (this.inFlight = undefined));
    return this.inFlight;
  }

  private async readAll(): Promise<void> {
    if (!this.d.enabled() || !this.d.client) return;
    const moved = await Promise.all(this.stored().map((a) => this.readOne(a)));
    if (moved.some(Boolean)) this.d.onChange();
  }

  private async readCalendar(id: string, calendarId: string, src: string): Promise<RawMeeting[]> {
    const { from, to } = this.d.window();
    const path =
      calendarId === 'primary'
        ? '/me/calendarView'
        : `/me/calendars/${encodeURIComponent(calendarId)}/calendarView`;
    const q = new URLSearchParams({
      startDateTime: new Date(from).toISOString(),
      endDateTime: new Date(to).toISOString(),
      $top: '200',
      $select:
        'id,subject,start,end,isAllDay,isCancelled,showAs,responseStatus,location,onlineMeeting,onlineMeetingUrl,bodyPreview,webLink,seriesMasterId,attendees,organizer,isOrganizer',
    });
    const out: RawMeeting[] = [];
    let url: string | undefined = `${GRAPH}${path}?${q.toString()}`;
    for (let page = 0; url && page < 10; page += 1) {
      const j = await this.graph(id, url);
      for (const ev of Array.isArray(j.value) ? j.value : []) {
        const m = graphToMeeting(src, calendarId, ev);
        if (m) out.push(m);
      }
      const next = str(j['@odata.nextLink']);
      url = next?.startsWith(GRAPH) ? next : undefined;
    }
    return out;
  }

  private async readOne(a: StoredAccount): Promise<boolean> {
    const before = this.runs.get(a.id);
    const src = `${MS_SOURCE_PREFIX}${a.id}`;
    let next: Run;
    try {
      const lists = await Promise.all(a.calendarIds.map((c) => this.readCalendar(a.id, c, src)));
      next = {
        meetings: lists.flat().sort((x, y) => x.start - y.start),
        lastSyncAt: this.d.now(),
        lastError: null,
      };
    } catch (e) {
      const msg = e instanceof AccountError ? e.message : 'Microsoft Graph could not be reached.';
      this.d.log.warn({ err: (e as Error).name, account: a.id }, 'microsoft calendar read failed');
      next = {
        meetings: before?.meetings ?? [],
        lastSyncAt: before?.lastSyncAt ?? null,
        lastError: msg,
      };
    }
    this.runs.set(a.id, next);
    return (
      JSON.stringify(next.meetings) !== JSON.stringify(before?.meetings ?? []) ||
      next.lastError !== (before?.lastError ?? null)
    );
  }

  /**
   * Adds a meeting to the account's default calendar. Exchange mails the guests; a Teams link asked for comes back
   * on the event (work and school accounts; a personal account gets none).
   */
  async create(id: string, m: LocalMeetingInput): Promise<CreatedEvent> {
    const a = this.stored().find((x) => x.id === id);
    if (!a) throw new AccountError('That account is gone.');
    if (!a.writable) throw new AccountError('Allow saving meetings to this account first.');
    const res = await this.d.http.send({
      method: 'POST',
      url: `${GRAPH}/me/events`,
      headers: { authorization: `Bearer ${await this.accessToken(id)}` },
      body: graphEventBody(m),
      maxRetries: 0,
    });
    if (res.status === 401 || res.status === 403) {
      throw new AccountError(
        `${a.email ?? 'Microsoft'} refused the new meeting. Allow saving meetings to it again.`,
      );
    }
    if (res.status === 400) {
      const msg = rec(rec(res.json).error).message;
      throw new AccountError(
        `Microsoft refused the meeting${typeof msg === 'string' && msg ? `: ${msg.slice(0, 200)}` : ''}.`,
      );
    }
    if (res.status !== 201 && res.status !== 200) {
      throw new AccountError(`Microsoft Graph answered HTTP ${res.status}.`);
    }
    void this.refresh();
    const ev = rec(res.json);
    const joinUrl =
      m.conference === 'teams'
        ? meetingLinkIn(str(rec(ev.onlineMeeting).joinUrl), ev.onlineMeetingUrl)
        : m.joinUrl;
    return {
      joinUrl,
      htmlLink: safeExternalUrl(ev.webLink),
      invited: m.guests?.length ?? 0,
      linkPending: false,
    };
  }

  /** Changes a meeting you organise on this account. Exchange mails the guests the update. */
  async editEvent(
    id: string,
    eventId: string,
    e: AccountMeetingEdit,
    before: MeetingBefore,
  ): Promise<CreatedEvent> {
    const a = this.writableAccount(id);
    const addTeams = e.conference === 'teams' && before.provider !== 'teams';
    const body = graphEventBody({
      title: e.title,
      start: e.start,
      end: e.end,
      timeZone: e.timeZone,
      joinUrl: before.provider === 'teams' || addTeams ? null : e.joinUrl,
      place: e.place,
      notes: null,
      repeat: null,
      guests: e.guests,
      conference: addTeams ? 'teams' : 'none',
    });
    delete body.body;
    if (!guestsChanged(e, before)) delete body.attendees;
    if (e.place === before.place && e.joinUrl === before.joinUrl) delete body.location;
    else if (!body.location) body.location = { displayName: '' };
    const res = await this.d.http.send({
      method: 'PATCH',
      url: `${GRAPH}/me/events/${encodeURIComponent(eventId)}`,
      headers: { authorization: `Bearer ${await this.accessToken(id)}` },
      body,
      maxRetries: 0,
    });
    graphFail(res, a.email ?? 'Microsoft', 'the change');
    void this.refresh();
    const ev = rec(res.json);
    return {
      joinUrl: meetingLinkIn(str(rec(ev.onlineMeeting).joinUrl), ev.onlineMeetingUrl) ?? e.joinUrl,
      htmlLink: safeExternalUrl(ev.webLink),
      invited: e.guests.length,
      linkPending: false,
    };
  }

  /** Cancels a meeting you organise: with guests, Exchange sends them the cancellation. */
  async cancelEvent(id: string, eventId: string, notify: boolean): Promise<void> {
    const a = this.writableAccount(id);
    const url = `${GRAPH}/me/events/${encodeURIComponent(eventId)}`;
    const res = await this.d.http.send(
      notify
        ? {
            method: 'POST',
            url: `${url}/cancel`,
            headers: { authorization: `Bearer ${await this.accessToken(id)}` },
            body: {},
            maxRetries: 0,
          }
        : {
            method: 'DELETE',
            url,
            headers: { authorization: `Bearer ${await this.accessToken(id)}` },
            maxRetries: 0,
          },
    );
    if (res.status === 404) return;
    graphFail(res, a.email ?? 'Microsoft', 'the cancellation');
    void this.refresh();
  }

  private writableAccount(id: string) {
    const a = this.stored().find((x) => x.id === id);
    if (!a) throw new AccountError('That account is gone.');
    if (!a.writable) throw new AccountError('Allow saving meetings to this account first.');
    return a;
  }
}

/** Throws a plain-words error for a Graph answer that is not a success. */
function graphFail(res: { status: number; json: unknown }, who: string, what: string): void {
  if (res.status >= 200 && res.status < 300) return;
  const msg = rec(rec(res.json).error).message;
  const why = typeof msg === 'string' && msg ? `: ${msg.slice(0, 200)}` : '';
  if (res.status === 401) throw new AccountError(`${who} needs to be signed in again.`);
  if (res.status === 403) {
    throw new AccountError(
      `${who} refused ${what}${why}. Only the organizer can change a meeting.`,
    );
  }
  if (res.status === 400) throw new AccountError(`Microsoft refused ${what}${why}.`);
  throw new AccountError(`Microsoft Graph answered HTTP ${res.status}.`);
}
