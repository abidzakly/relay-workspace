import { randomBytes, randomUUID } from 'node:crypto';
import {
  CALENDAR_MAX_ACCOUNTS,
  safeExternalUrl,
  type CalendarAccount,
  type CalendarAccountUpdate,
  type CalendarListResult,
  type CalendarSource,
  type AccountMeetingEdit,
  type LocalMeetingInput,
  type Meeting,
  type MeetLinkMaker,
} from '@relay/shared';
import type { ConfigStore } from '../../config/store';
import type { Logger } from '../../util/logger';
import type { HttpClient } from '../httpClient';
import { OAuthError, type GoogleAccountGrant, type OAuthHub } from '../oauth/oauthHub';
import { CALENDAR_WRITE_SCOPE, MEET_SCOPE } from '../oauth/providers';
import { listCalendars } from './calendarList';
import { GoogleError, listEvents, type RawMeeting } from './googleCalendar';
import { validZone, zonedEpoch } from './zoned';

/**
 * More Google accounts for Meetings (a campus account next to a work one). Each signs in on its own through the same
 * OAuth client as the main Google sign-in, picks its calendars, and is read every 2 minutes. One that was signed in
 * with the write scope takes new meetings from Relay ("Save to").
 *   state.calendar.accounts            [{ id, provider, email, calendarIds, writable, color }]
 *   secret.calendar.account.<id>       { refreshToken, accessToken, expiresAt, scopes } (encrypted)
 */

const KEY = 'calendar.accounts';
const tokenKey = (id: string) => `calendar.account.${id}`;
export const ACCOUNT_SOURCE_PREFIX = 'google:';
const POLL_MS = 2 * 60_000;
const EVENTS_URL = (calendarId: string) =>
  `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

interface StoredAccount {
  id: string;
  provider: 'google';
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

export class AccountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccountError';
  }
}

/** `YYYY-MM-DD` (end of that day in `tz`) -> an RRULE UNTIL in UTC. */
function untilUtc(ymd: string, tz: string): string {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  const at = zonedEpoch({ year: y, month: m, day: d, hour: 23, minute: 59, second: 59 }, tz);
  return new Date(at)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

/** A meeting typed in Relay -> a Calendar v3 event body. Pure. */
export function eventBody(m: LocalMeetingInput, requestId?: string): Record<string, unknown> {
  const tz = validZone(m.timeZone) ? m.timeZone : 'UTC';
  // A Meet link made with the event replaces a typed one.
  const joinUrl = m.conference === 'meet' ? null : m.joinUrl;
  const notes = [m.notes, joinUrl ? `Join: ${joinUrl}` : null].filter(Boolean).join('\n\n');
  return {
    summary: m.title,
    ...(m.guests?.length ? { attendees: m.guests.map((email) => ({ email })) } : {}),
    ...(m.conference === 'meet'
      ? {
          conferenceData: {
            createRequest: {
              requestId: requestId ?? randomUUID(),
              conferenceSolutionKey: { type: 'hangoutsMeet' },
            },
          },
        }
      : {}),
    start: { dateTime: new Date(m.start).toISOString(), timeZone: tz },
    end: { dateTime: new Date(m.end).toISOString(), timeZone: tz },
    ...(m.place || joinUrl ? { location: m.place ?? joinUrl } : {}),
    ...(notes ? { description: notes } : {}),
    ...(m.repeat
      ? {
          recurrence: [
            `RRULE:FREQ=WEEKLY;BYDAY=${m.repeat.weekdays.map((d) => BYDAY[d]).join(',')};UNTIL=${untilUtc(m.repeat.until, tz)}`,
          ],
        }
      : {}),
  };
}

const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** What a calendar made of a new meeting. */
export interface CreatedEvent {
  joinUrl: string | null;
  htmlLink: string | null;
  invited: number;
  linkPending: boolean;
}

/** `: <Google's own message>`, or nothing. */
function googleReason(json: unknown): string {
  const msg = rec(rec(json).error).message;
  return typeof msg === 'string' && msg ? `: ${msg.slice(0, 200)}` : '';
}

function meetStatus(ev: Record<string, unknown>): string | null {
  const s = rec(rec(rec(ev.conferenceData).createRequest).status).statusCode;
  return typeof s === 'string' ? s : null;
}

/** The Meet link of an event: `hangoutLink`, else the video entry point. */
export function meetUriOf(ev: Record<string, unknown>): string | null {
  const points = rec(ev.conferenceData).entryPoints;
  const video = Array.isArray(points)
    ? points.map(rec).find((p) => p.entryPointType === 'video')
    : undefined;
  return safeExternalUrl(ev.hangoutLink) ?? safeExternalUrl(video?.uri);
}

/**
 * Inserts a meeting into `primary` with `token`: guests get Google's invitation (`sendUpdates=all`), a Meet link asked
 * for is made with the event and read back a few times while Google still has it pending. `who` names the account in
 * errors. Shared by the main sign-in and the extra accounts.
 */
export async function insertGoogleEvent(
  http: HttpClient,
  token: string,
  m: LocalMeetingInput,
  who: string,
): Promise<CreatedEvent> {
  const q = new URLSearchParams({
    sendUpdates: m.guests?.length ? 'all' : 'none',
    ...(m.conference === 'meet' ? { conferenceDataVersion: '1' } : {}),
  });
  const res = await http.send({
    method: 'POST',
    url: `${EVENTS_URL('primary')}?${q.toString()}`,
    headers: { authorization: `Bearer ${token}` },
    body: eventBody(m),
    maxRetries: 0,
  });
  googleFail(res, who, 'the new meeting');
  let ev = rec(res.json);
  // The Meet link is made asynchronously: read the event again while it is pending.
  for (let i = 0; i < 3 && m.conference === 'meet' && meetStatus(ev) === 'pending'; i += 1) {
    await new Promise((r) => setTimeout(r, 700));
    const again = await http.send({
      url: `${EVENTS_URL('primary')}/${encodeURIComponent(String(ev.id ?? ''))}`,
      headers: { authorization: `Bearer ${token}` },
    });
    if (again.status !== 200) break;
    ev = rec(again.json);
  }
  const joinUrl = m.conference === 'meet' ? meetUriOf(ev) : m.joinUrl;
  return {
    joinUrl,
    htmlLink: safeExternalUrl(ev.htmlLink),
    invited: m.guests?.length ?? 0,
    linkPending: m.conference === 'meet' && !joinUrl,
  };
}

/** Throws a plain-words error for a Google Calendar answer that is not 200/204. */
function googleFail(res: { status: number; json: unknown }, who: string, what: string): void {
  if (res.status === 200 || res.status === 204) return;
  if (res.status === 401) throw new AccountError(`${who} needs to be signed in again.`);
  if (res.status === 403) {
    throw new AccountError(
      `${who} refused ${what}${googleReason(res.json)}. Only the organizer can change a meeting, and Relay needs to be allowed to save to this calendar.`,
    );
  }
  if (res.status === 404 || res.status === 410) {
    throw new AccountError('That meeting is no longer on the calendar.');
  }
  if (res.status === 400) {
    throw new AccountError(`Google Calendar refused ${what}${googleReason(res.json)}.`);
  }
  throw new AccountError(`Google Calendar answered HTTP ${res.status}.`);
}

/** What a meeting looked like when Relay last read it: an edit sends only what changed. */
export type MeetingBefore = Pick<
  Meeting,
  'guests' | 'guestCount' | 'joinUrl' | 'place' | 'provider'
>;

const sameGuests = (a: string[], b: string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

/** Guests changed but Relay does not hold the full list: changing it would drop the others. */
export function guestsChanged(e: AccountMeetingEdit, before: MeetingBefore): boolean {
  const changed = !sameGuests(
    e.guests,
    before.guests.map((g) => g.email),
  );
  if (changed && before.guestCount > before.guests.length) {
    throw new AccountError(
      'This meeting has more guests than Relay reads. Change its guests in the calendar itself.',
    );
  }
  return changed;
}

/**
 * Changes one event (one occurrence of a repeating one) Relay can save to. Guests get Google's update; a Meet link
 * asked for is added when it has none. The description is left as it is.
 */
export async function patchGoogleEvent(
  http: HttpClient,
  token: string,
  where: { calendarId: string; eventId: string },
  e: AccountMeetingEdit,
  before: MeetingBefore,
  who: string,
): Promise<CreatedEvent> {
  const tz = validZone(e.timeZone) ? e.timeZone : 'UTC';
  const addMeet = e.conference === 'meet' && before.provider !== 'meet';
  const body: Record<string, unknown> = {
    summary: e.title,
    start: { dateTime: new Date(e.start).toISOString(), timeZone: tz },
    end: { dateTime: new Date(e.end).toISOString(), timeZone: tz },
  };
  if (guestsChanged(e, before)) {
    body.attendees = e.guests.map((email) => {
      const was = before.guests.find((g) => g.email === email)?.response;
      return { email, responseStatus: was && was !== 'none' ? was : 'needsAction' };
    });
  }
  if (e.place !== before.place || (e.joinUrl !== before.joinUrl && !addMeet)) {
    const join = before.provider === 'meet' || addMeet ? null : e.joinUrl;
    body.location = e.place ?? join ?? '';
  }
  if (addMeet) {
    body.conferenceData = {
      createRequest: { requestId: randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } },
    };
  }
  const q = new URLSearchParams({
    sendUpdates: before.guests.length || e.guests.length ? 'all' : 'none',
    ...(addMeet ? { conferenceDataVersion: '1' } : {}),
  });
  const url = `${EVENTS_URL(where.calendarId)}/${encodeURIComponent(where.eventId)}`;
  const res = await http.send({
    method: 'PATCH',
    url: `${url}?${q.toString()}`,
    headers: { authorization: `Bearer ${token}` },
    body,
    maxRetries: 0,
  });
  googleFail(res, who, 'the change');
  const ev = rec(res.json);
  const joinUrl = meetUriOf(ev) ?? e.joinUrl;
  return {
    joinUrl,
    htmlLink: safeExternalUrl(ev.htmlLink),
    invited: e.guests.length,
    linkPending: addMeet && !meetUriOf(ev),
  };
}

/** Cancels one event (one occurrence of a repeating one); guests get Google's cancellation. */
export async function deleteGoogleEvent(
  http: HttpClient,
  token: string,
  where: { calendarId: string; eventId: string },
  notify: boolean,
  who: string,
): Promise<void> {
  const url = `${EVENTS_URL(where.calendarId)}/${encodeURIComponent(where.eventId)}`;
  const res = await http.send({
    method: 'DELETE',
    url: `${url}?sendUpdates=${notify ? 'all' : 'none'}`,
    headers: { authorization: `Bearer ${token}` },
    maxRetries: 0,
  });
  // Already gone counts as done.
  if (res.status === 404 || res.status === 410) return;
  googleFail(res, who, 'the cancellation');
}

export class GoogleAccounts {
  private readonly runs = new Map<string, Run>();
  private timer: NodeJS.Timeout | undefined;
  private inFlight: Promise<void> | undefined;

  constructor(
    private readonly d: {
      config: Pick<ConfigStore, 'getState' | 'setState' | 'getSecret' | 'setSecret'>;
      http: HttpClient;
      log: Logger;
      oauth: Pick<
        OAuthHub,
        'beginGoogleAccount' | 'refreshGoogleAccount' | 'revokeGoogleAccount' | 'connection'
      >;
      enabled: () => boolean;
      window: () => { from: number; to: number };
      onChange: () => void;
      now: () => number;
    },
  ) {}

  /** The shared Google sign-in client is set up in `.env`. */
  available(): boolean {
    return this.d.oauth.connection('google').available;
  }

  start(): void {
    if (this.timer) return;
    const tick = () => {
      void this.refresh().finally(() => {
        if (this.timer) this.timer = setTimeout(tick, POLL_MS);
      });
    };
    this.timer = setTimeout(tick, 4_000);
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

  list(): CalendarAccount[] {
    return this.stored().map((a) => {
      const run = this.runs.get(a.id);
      return {
        id: a.id,
        provider: a.provider,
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
      id: `${ACCOUNT_SOURCE_PREFIX}${a.id}`,
      kind: 'google',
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

  /** The sign-in granted the Meet scope. */
  private canMeet(id: string): boolean {
    return this.tokens(id)?.scopes.includes(MEET_SCOPE) ?? false;
  }

  /** Each account as a Meet link maker; one without the scope is listed not ready (for "Allow"). */
  makers(): MeetLinkMaker[] {
    return this.stored().map((a) => ({
      id: `${ACCOUNT_SOURCE_PREFIX}${a.id}`,
      provider: 'meet',
      account: a.email,
      ready: this.canMeet(a.id),
      accountId: a.id,
    }));
  }

  /** A token for the Meet API, when the account allowed it. */
  async meetToken(id: string): Promise<string> {
    if (!this.stored().some((a) => a.id === id)) throw new AccountError('That account is gone.');
    if (!this.canMeet(id)) throw new AccountError('Allow this account to make Meet links first.');
    return this.accessToken(id).catch((e: unknown) => {
      throw new AccountError(e instanceof Error ? e.message : 'Sign this account in again.');
    });
  }

  /**
   * The sign-in page for a new account, or (with `accountId`) to sign one in again, e.g. to allow saving or Meet
   * links. Signing in again keeps what the account had: Google adds the new scope to the earlier grant.
   */
  begin(o: { write: boolean; meet?: boolean; accountId?: string | undefined }): string {
    const a = o.accountId ? this.stored().find((x) => x.id === o.accountId) : undefined;
    if (!a && this.stored().length >= CALENDAR_MAX_ACCOUNTS) {
      throw new AccountError(`At most ${CALENDAR_MAX_ACCOUNTS} extra accounts.`);
    }
    try {
      return this.d.oauth.beginGoogleAccount({
        write: o.write || !!a?.writable,
        meet: !!o.meet || (a ? this.canMeet(a.id) : false),
        loginHint: a?.email ?? undefined,
      });
    } catch (e) {
      if (e instanceof OAuthError) throw new AccountError(e.message);
      throw e;
    }
  }

  /** Google's grant for an account (from the OAuth callback). The same e-mail again updates that account. */
  accept(g: GoogleAccountGrant): void {
    const main = this.d.oauth.connection('google').account;
    if (g.account && main && g.account.toLowerCase() === main.toLowerCase()) {
      throw new OAuthError(
        `${g.account} is already your main Google sign-in. Pick another account.`,
      );
    }
    const list = this.stored();
    const same = list.find(
      (a) => !!g.account && a.email?.toLowerCase() === g.account.toLowerCase(),
    );
    const id = same?.id ?? randomBytes(6).toString('hex');
    if (!same && list.length >= CALENDAR_MAX_ACCOUNTS) {
      throw new OAuthError(`At most ${CALENDAR_MAX_ACCOUNTS} extra accounts.`);
    }
    const tokens: Tokens = {
      refreshToken: g.refreshToken,
      accessToken: g.accessToken,
      expiresAt: g.expiresAt,
      scopes: g.scopes,
    };
    this.d.config.setSecret(tokenKey(id), JSON.stringify(tokens));
    const writable = g.scopes.includes(CALENDAR_WRITE_SCOPE);
    if (same) {
      same.writable = writable || same.writable;
      this.save(list);
    } else {
      this.save([
        ...list,
        {
          id,
          provider: 'google',
          email: g.account,
          calendarIds: ['primary'],
          writable,
          color: null,
        },
      ]);
    }
    this.d.onChange();
    void this.refresh();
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

  async remove(id: string): Promise<CalendarAccount[]> {
    const t = this.tokens(id);
    this.save(this.stored().filter((a) => a.id !== id));
    this.d.config.setSecret(tokenKey(id), null);
    this.runs.delete(id);
    if (t) await this.d.oauth.revokeGoogleAccount(t.refreshToken);
    this.d.onChange();
    return this.list();
  }

  private async accessToken(id: string): Promise<string> {
    const t = this.tokens(id);
    if (!t) throw new GoogleError('Sign this account in again.', true);
    if (t.expiresAt !== null && t.expiresAt - 60_000 > this.d.now()) return t.accessToken;
    try {
      const r = await this.d.oauth.refreshGoogleAccount(t.refreshToken);
      const next: Tokens = {
        ...t,
        accessToken: r.accessToken,
        expiresAt: r.expiresAt,
        refreshToken: r.refreshToken ?? t.refreshToken,
        scopes: r.scopes ?? t.scopes,
      };
      this.d.config.setSecret(tokenKey(id), JSON.stringify(next));
      return r.accessToken;
    } catch (e) {
      if (e instanceof OAuthError) throw new GoogleError(e.message, e.revoked);
      throw e;
    }
  }

  /** The account's calendars, for its checklist. */
  async calendars(id: string): Promise<CalendarListResult> {
    return listCalendars(this.d.http, await this.accessToken(id));
  }

  refresh(): Promise<void> {
    this.inFlight ??= this.readAll().finally(() => (this.inFlight = undefined));
    return this.inFlight;
  }

  private async readAll(): Promise<void> {
    if (!this.d.enabled()) return;
    const moved = await Promise.all(this.stored().map((a) => this.readOne(a)));
    if (moved.some(Boolean)) this.d.onChange();
  }

  private async readOne(a: StoredAccount): Promise<boolean> {
    const before = this.runs.get(a.id);
    let next: Run;
    try {
      const token = await this.accessToken(a.id);
      const range = this.d.window();
      const lists = await Promise.all(
        a.calendarIds.map((calendarId) =>
          listEvents(this.d.http, { accessToken: token, calendarId, ...range }),
        ),
      );
      const src = `${ACCOUNT_SOURCE_PREFIX}${a.id}`;
      next = {
        meetings: lists
          .flatMap((l) => l.meetings)
          .map((m) => ({
            ...m,
            id: `${src}|${m.id}`.slice(0, 600),
            sourceId: src,
            calendarId: `${src}|${m.calendarId}`.slice(0, 255),
          })),
        lastSyncAt: this.d.now(),
        lastError: null,
      };
    } catch (e) {
      const msg = e instanceof GoogleError ? e.message : 'Google Calendar could not be reached.';
      this.d.log.warn({ err: (e as Error).name, account: a.id }, 'calendar account read failed');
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
   * Adds a meeting to the account's own calendar. Guests get Google's invitation (`sendUpdates=all`); a Meet link
   * asked for is made with the event, and read back a few times while Google still has it pending.
   */
  async create(id: string, m: LocalMeetingInput): Promise<CreatedEvent> {
    const a = this.stored().find((x) => x.id === id);
    if (!a) throw new AccountError('That account is gone.');
    if (!a.writable) throw new AccountError('Allow saving meetings to this account first.');
    const token = await this.accessToken(id).catch((e: unknown) => {
      throw new AccountError(e instanceof Error ? e.message : 'Sign this account in again.');
    });
    const made = await insertGoogleEvent(this.d.http, token, m, a.email ?? 'Google');
    void this.refresh();
    return made;
  }

  /** Changes a meeting you organise on this account. */
  async editEvent(
    id: string,
    where: { calendarId: string; eventId: string },
    e: AccountMeetingEdit,
    before: MeetingBefore,
  ): Promise<CreatedEvent> {
    const a = this.writableAccount(id);
    const made = await patchGoogleEvent(
      this.d.http,
      await this.writeToken(id),
      where,
      e,
      before,
      a.email ?? 'Google',
    );
    void this.refresh();
    return made;
  }

  /** Cancels a meeting you organise on this account. */
  async cancelEvent(
    id: string,
    where: { calendarId: string; eventId: string },
    notify: boolean,
  ): Promise<void> {
    const a = this.writableAccount(id);
    await deleteGoogleEvent(
      this.d.http,
      await this.writeToken(id),
      where,
      notify,
      a.email ?? 'Google',
    );
    void this.refresh();
  }

  private writableAccount(id: string) {
    const a = this.stored().find((x) => x.id === id);
    if (!a) throw new AccountError('That account is gone.');
    if (!a.writable) throw new AccountError('Allow saving meetings to this account first.');
    return a;
  }

  private writeToken(id: string): Promise<string> {
    return this.accessToken(id).catch((e: unknown) => {
      throw new AccountError(e instanceof Error ? e.message : 'Sign this account in again.');
    });
  }
}
