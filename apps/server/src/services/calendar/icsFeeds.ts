import { randomBytes } from 'node:crypto';
import {
  CALENDAR_MAX_FEEDS,
  type CalendarFeed,
  type CalendarFeedCreate,
  type CalendarFeedUpdate,
  type CalendarSource,
} from '@relay/shared';
import type { ConfigStore } from '../../config/store';
import type { Logger } from '../../util/logger';
import type { HttpClient } from '../httpClient';
import type { RawMeeting } from './googleCalendar';
import { IcsParseError, parseIcs } from './icsParse';

/**
 * Calendar feeds: iCal links read on a timer and merged into Meetings next to Google. Covers what has no sign-in here:
 * Outlook's published calendar, an LMS calendar export, a second Google account's secret address. Read-only.
 *   state.calendar.feeds          [{ id, label, color, enabled }]
 *   secret.calendar.feed.<id>     the link (encrypted: anyone with it can read the calendar)
 * What was read (meetings, last sync, last error) stays in memory; the first poll after a restart fills it again.
 */

const FEEDS = 'calendar.feeds';
const urlSecret = (id: string) => `calendar.feed.${id}`;
export const ICS_SOURCE_PREFIX = 'ics:';
export const FEED_POLL_MS = 5 * 60_000;
const MAX_REDIRECTS = 3;

interface StoredFeed {
  id: string;
  label: string;
  color: string | null;
  enabled: boolean;
}

interface FeedRun {
  meetings: RawMeeting[];
  lastSyncAt: number | null;
  lastError: string | null;
}

/** A feed problem worded for a person. Never carries the link. */
export class FeedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FeedError';
  }
}

/** `webcal://` is the same link over https; anything but https is refused. */
export function feedHttpsUrl(raw: string): string {
  const s = raw.trim().replace(/^webcal:\/\//i, 'https://');
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new FeedError('That is not a valid link.');
  }
  if (u.protocol !== 'https:') throw new FeedError('Only https:// (or webcal://) links are read.');
  return u.toString();
}

const hostOf = (url: string | undefined) => {
  try {
    return url ? new URL(url).hostname : '';
  } catch {
    return '';
  }
};

export interface IcsFeedDeps {
  config: Pick<ConfigStore, 'getState' | 'setState' | 'getSecret' | 'setSecret'>;
  http: HttpClient;
  log: Logger;
  /** The range to read: the same as Google's. */
  window: () => { from: number; to: number };
  /** The Calendar feature is on. */
  enabled: () => boolean;
  /** What was read changed (meetings, a sync time, an error). */
  onChange: () => void;
  now?: () => number;
}

export class IcsFeedService {
  private readonly now: () => number;
  private readonly runs = new Map<string, FeedRun>();
  private timer: NodeJS.Timeout | undefined;
  private stopped = true;
  private inFlight: Promise<void> | undefined;

  constructor(private readonly d: IcsFeedDeps) {
    this.now = d.now ?? Date.now;
  }

  start(): void {
    if (this.timer) return;
    this.stopped = false;
    const tick = () => {
      void this.refresh().finally(() => {
        if (!this.stopped) this.timer = setTimeout(tick, FEED_POLL_MS);
      });
    };
    this.timer = setTimeout(tick, 3_000);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private stored(): StoredFeed[] {
    const raw = this.d.config.getState<StoredFeed[]>(FEEDS);
    return Array.isArray(raw) ? raw.filter((f) => f && typeof f.id === 'string') : [];
  }

  private save(list: StoredFeed[]): void {
    this.d.config.setState(FEEDS, list);
  }

  list(): CalendarFeed[] {
    return this.stored().map((f) => {
      const run = this.runs.get(f.id);
      return {
        id: f.id,
        label: f.label,
        host: hostOf(this.d.config.getSecret(urlSecret(f.id))),
        color: f.color,
        enabled: f.enabled,
        lastSyncAt: run?.lastSyncAt ?? null,
        lastError: run?.lastError ?? null,
        meetingCount: f.enabled ? (run?.meetings.length ?? 0) : 0,
      };
    });
  }

  /** The enabled feeds, as sources on the Meetings page. */
  sources(): CalendarSource[] {
    return this.stored()
      .filter((f) => f.enabled)
      .map((f) => ({
        id: `${ICS_SOURCE_PREFIX}${f.id}`,
        kind: 'ics',
        label: f.label,
        account: hostOf(this.d.config.getSecret(urlSecret(f.id))) || null,
        color: f.color,
        writable: false,
      }));
  }

  /** Meetings of the enabled feeds, as last read. */
  meetings(): RawMeeting[] {
    if (!this.d.enabled()) return [];
    return this.stored()
      .filter((f) => f.enabled)
      .flatMap((f) => this.runs.get(f.id)?.meetings ?? []);
  }

  /** Adds a feed. The link is read first: one that does not give a calendar is not kept. */
  async add(input: CalendarFeedCreate): Promise<CalendarFeed[]> {
    const list = this.stored();
    if (list.length >= CALENDAR_MAX_FEEDS) {
      throw new FeedError(`At most ${CALENDAR_MAX_FEEDS} calendar feeds.`);
    }
    const url = feedHttpsUrl(input.url);
    const id = randomBytes(6).toString('hex');
    const meetings = await this.fetchFeed(id, url);
    this.d.config.setSecret(urlSecret(id), url);
    this.save([...list, { id, label: input.label, color: input.color, enabled: true }]);
    this.runs.set(id, { meetings, lastSyncAt: this.now(), lastError: null });
    this.d.onChange();
    return this.list();
  }

  async update(id: string, patch: CalendarFeedUpdate): Promise<CalendarFeed[]> {
    const list = this.stored();
    const f = list.find((x) => x.id === id);
    if (!f) throw new FeedError('That calendar feed is gone.');
    if (patch.url !== undefined) {
      const url = feedHttpsUrl(patch.url);
      const meetings = await this.fetchFeed(id, url);
      this.d.config.setSecret(urlSecret(id), url);
      this.runs.set(id, { meetings, lastSyncAt: this.now(), lastError: null });
    }
    if (patch.label !== undefined) f.label = patch.label;
    if (patch.color !== undefined) f.color = patch.color;
    if (patch.enabled !== undefined) f.enabled = patch.enabled;
    this.save(list);
    if (patch.enabled) void this.refreshOne(f);
    this.d.onChange();
    return this.list();
  }

  remove(id: string): CalendarFeed[] {
    this.save(this.stored().filter((f) => f.id !== id));
    this.d.config.setSecret(urlSecret(id), null);
    this.runs.delete(id);
    this.d.onChange();
    return this.list();
  }

  /** Re-reads every enabled feed. One round at a time; a second call waits for the one in flight. */
  refresh(): Promise<void> {
    this.inFlight ??= this.readAll().finally(() => (this.inFlight = undefined));
    return this.inFlight;
  }

  private async readAll(): Promise<void> {
    if (!this.d.enabled()) return;
    const feeds = this.stored().filter((f) => f.enabled);
    const changed = await Promise.all(feeds.map((f) => this.refreshOne(f, false)));
    if (changed.some(Boolean)) this.d.onChange();
  }

  /** Reads one feed; true when what it shows changed. A failed read keeps the last meetings and says why. */
  private async refreshOne(f: StoredFeed, emit = true): Promise<boolean> {
    const url = this.d.config.getSecret(urlSecret(f.id));
    const before = this.runs.get(f.id);
    let next: FeedRun;
    if (!url) {
      next = { meetings: [], lastSyncAt: null, lastError: 'The link is missing. Add it again.' };
    } else {
      try {
        next = {
          meetings: await this.fetchFeed(f.id, url),
          lastSyncAt: this.now(),
          lastError: null,
        };
      } catch (e) {
        const msg = e instanceof FeedError ? e.message : 'The calendar feed could not be read.';
        this.d.log.warn({ err: (e as Error).name, feed: f.id }, 'calendar feed read failed');
        next = {
          meetings: before?.meetings ?? [],
          lastSyncAt: before?.lastSyncAt ?? null,
          lastError: msg,
        };
      }
    }
    this.runs.set(f.id, next);
    const moved =
      JSON.stringify(next.meetings) !== JSON.stringify(before?.meetings ?? []) ||
      next.lastError !== (before?.lastError ?? null);
    if (moved && emit) this.d.onChange();
    return moved;
  }

  /** GET the link (following a few https redirects) and parse it inside the read range. */
  private async fetchFeed(id: string, url: string): Promise<RawMeeting[]> {
    let at = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      let res;
      try {
        res = await this.d.http.send({
          url: at,
          headers: { accept: 'text/calendar, text/plain;q=0.9, */*;q=0.5' },
          timeoutMs: 20_000,
        });
      } catch {
        throw new FeedError('The calendar feed could not be reached.');
      }
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.location;
        const next = Array.isArray(loc) ? loc[0] : loc;
        if (!next) throw new FeedError(`The calendar feed answered HTTP ${res.status}.`);
        at = feedHttpsUrl(new URL(next, at).toString());
        continue;
      }
      if (res.status === 401 || res.status === 403)
        throw new FeedError('The calendar feed refused the read. The link may have been reset.');
      if (res.status === 404) throw new FeedError('The calendar feed was not found.');
      if (res.status !== 200) throw new FeedError(`The calendar feed answered HTTP ${res.status}.`);
      if (!/BEGIN:VCALENDAR/i.test(res.text)) {
        throw new FeedError('The link did not return a calendar (iCal) file.');
      }
      try {
        return parseIcs(res.text, { sourceId: `${ICS_SOURCE_PREFIX}${id}`, ...this.d.window() });
      } catch (e) {
        if (e instanceof IcsParseError) throw new FeedError(e.message);
        throw e;
      }
    }
    throw new FeedError('The calendar feed redirected too many times.');
  }
}
