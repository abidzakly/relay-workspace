import { randomBytes } from 'node:crypto';
import {
  MAIN_GOOGLE_MAKER,
  MEET_LINKS_MAX,
  MeetLinkSchema,
  safeExternalUrl,
  type MeetLink,
  type MeetLinkMaker,
  type MeetLinkProvider,
} from '@relay/shared';
import type { ConfigStore } from '../../config/store';
import type { Logger } from '../../util/logger';
import type { HttpClient } from '../httpClient';
import type { OAuthHub } from '../oauth/oauthHub';
import { AccountError, ACCOUNT_SOURCE_PREFIX, type GoogleAccounts } from './googleAccounts';
import { MS_SOURCE_PREFIX, type MicrosoftAccounts } from './microsoftAccounts';

/**
 * Meeting links made without a calendar event: "Create a link for later" and "Start an instant meeting". A Google Meet
 * room comes from the Meet API (`spaces.create`, scope `meetings.space.created`), with the main Google sign-in or an
 * extra Google account; a Teams meeting from Graph (`/me/onlineMeetings`) with a work or school Microsoft account.
 * The newest links are kept so none is lost after the toast:
 *   state.calendar.links   [{ id, provider, maker, account, uri, code, name, createdAt }]
 * Nothing is deleted at the provider when a link is forgotten here: Meet has no call for that, and the room simply
 * goes unused.
 */

const KEY = 'calendar.links';
const MEET_SPACES_URL = 'https://meet.googleapis.com/v2/spaces';
const GRAPH_MEETINGS_URL = 'https://graph.microsoft.com/v1.0/me/onlineMeetings';
const HOUR_MS = 3_600_000;

/** Why a link could not be made; `code` tells the page which fix to offer. */
export type MeetLinkErrorCode =
  'allow' | 'signin' | 'api_off' | 'not_supported' | 'gone' | 'failed';

export class MeetLinkError extends Error {
  constructor(
    message: string,
    readonly code: MeetLinkErrorCode,
  ) {
    super(message);
    this.name = 'MeetLinkError';
  }
}

const rec = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** Google's error body -> what to tell the person and which fix to offer. Pure. */
export function googleMeetError(status: number, body: unknown): MeetLinkError {
  const err = rec(rec(body).error);
  const text = `${str(err.status) ?? ''} ${str(err.message) ?? ''} ${JSON.stringify(err.details ?? '')}`;
  if (status === 401)
    return new MeetLinkError('Google no longer accepts this sign-in. Sign in again.', 'signin');
  if (/SERVICE_DISABLED|has not been used|is disabled/i.test(text)) {
    return new MeetLinkError(
      'The Google Meet API is off in your Google Cloud project. Turn it on (Settings → Google shows the link), then try again.',
      'api_off',
    );
  }
  if (/insufficient|ACCESS_TOKEN_SCOPE/i.test(text)) {
    return new MeetLinkError('Allow Relay to make Meet links for this account first.', 'allow');
  }
  if (status === 403) {
    return new MeetLinkError(
      'Google refused to make a Meet room. Your Workspace admin may have turned Meet off for your account.',
      'not_supported',
    );
  }
  return new MeetLinkError(`Google Meet answered HTTP ${status}.`, 'failed');
}

export class MeetLinks {
  constructor(
    private readonly d: {
      config: Pick<ConfigStore, 'getState' | 'setState'>;
      http: HttpClient;
      log: Logger;
      oauth?: Pick<OAuthHub, 'hasGoogleFeature' | 'accessToken' | 'connection'> | undefined;
      /** The main Google sign-in is "Connect with Google" (not the own client in Advanced). */
      mainIsHub: () => boolean;
      google: Pick<GoogleAccounts, 'makers' | 'meetToken'> | undefined;
      microsoft: Pick<MicrosoftAccounts, 'makers' | 'meetToken'>;
      onChange: () => void;
      now: () => number;
    },
  ) {}

  /** Who can make a link: the main Google sign-in first, then the extra accounts. Not-ready ones can be allowed. */
  makers(): MeetLinkMaker[] {
    const main: MeetLinkMaker[] = [];
    const c = this.d.oauth?.connection('google');
    if (c?.connected && this.d.mainIsHub()) {
      main.push({
        id: MAIN_GOOGLE_MAKER,
        provider: 'meet',
        account: c.account,
        ready: !!this.d.oauth?.hasGoogleFeature('meet'),
        accountId: null,
      });
    }
    return [...main, ...(this.d.google?.makers() ?? []), ...this.d.microsoft.makers()];
  }

  list(): MeetLink[] {
    const raw = this.d.config.getState<unknown[]>(KEY);
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((r) => {
      const p = MeetLinkSchema.safeParse(r);
      return p.success ? [p.data] : [];
    });
  }

  private save(list: MeetLink[]): void {
    this.d.config.setState(KEY, list.slice(0, MEET_LINKS_MAX));
    this.d.onChange();
  }

  /** Makes a link with `makerId` and keeps it at the top of "Your links". */
  async create(makerId: string, name: string | null): Promise<MeetLink> {
    const maker = this.makers().find((m) => m.id === makerId);
    if (!maker) throw new MeetLinkError('That account is gone. Pick another one.', 'gone');
    if (!maker.ready) {
      throw new MeetLinkError(
        maker.provider === 'meet'
          ? 'Allow Relay to make Meet links for this account first.'
          : 'Allow Relay to make Teams links for this account first.',
        'allow',
      );
    }
    const made =
      maker.provider === 'meet'
        ? await this.makeMeet(makerId)
        : await this.makeTeams(makerId, name);
    const link: MeetLink = {
      id: randomBytes(6).toString('hex'),
      provider: maker.provider,
      maker: makerId,
      account: maker.account,
      uri: made.uri,
      code: made.code,
      name: name || null,
      createdAt: this.d.now(),
    };
    this.save([link, ...this.list()]);
    this.d.log.info({ provider: maker.provider }, 'meeting link made');
    return link;
  }

  rename(id: string, name: string | null): MeetLink[] {
    const list = this.list();
    const l = list.find((x) => x.id === id);
    if (!l) throw new MeetLinkError('That link is gone.', 'gone');
    l.name = name || null;
    this.save(list);
    return list;
  }

  /** Forgets it in Relay only. */
  forget(id: string): MeetLink[] {
    const list = this.list().filter((x) => x.id !== id);
    this.save(list);
    return list;
  }

  private async token(makerId: string, provider: MeetLinkProvider): Promise<string> {
    try {
      if (makerId === MAIN_GOOGLE_MAKER) {
        if (!this.d.oauth) throw new MeetLinkError('Google sign-in is not set up.', 'gone');
        return await this.d.oauth.accessToken('google');
      }
      if (provider === 'meet' && makerId.startsWith(ACCOUNT_SOURCE_PREFIX) && this.d.google) {
        return await this.d.google.meetToken(makerId.slice(ACCOUNT_SOURCE_PREFIX.length));
      }
      if (provider === 'teams' && makerId.startsWith(MS_SOURCE_PREFIX)) {
        return await this.d.microsoft.meetToken(makerId.slice(MS_SOURCE_PREFIX.length));
      }
    } catch (e) {
      if (e instanceof MeetLinkError) throw e;
      const msg = e instanceof Error ? e.message : 'Sign this account in again.';
      throw new MeetLinkError(
        msg,
        e instanceof AccountError && /Allow/.test(msg) ? 'allow' : 'signin',
      );
    }
    throw new MeetLinkError('That account is gone. Pick another one.', 'gone');
  }

  private async makeMeet(makerId: string): Promise<{ uri: string; code: string | null }> {
    const token = await this.token(makerId, 'meet');
    const res = await this.d.http
      .send({
        method: 'POST',
        url: MEET_SPACES_URL,
        headers: { authorization: `Bearer ${token}` },
        body: {},
        maxRetries: 0,
      })
      .catch(() => {
        throw new MeetLinkError(
          'Google Meet could not be reached. Check the connection.',
          'failed',
        );
      });
    const j = rec(res.json);
    const uri = safeExternalUrl(str(j.meetingUri) ?? '');
    if (res.status === 200 && uri) return { uri, code: str(j.meetingCode) ?? null };
    throw googleMeetError(res.status, res.json);
  }

  private async makeTeams(
    makerId: string,
    name: string | null,
  ): Promise<{ uri: string; code: string | null }> {
    const token = await this.token(makerId, 'teams');
    const t = this.d.now();
    const res = await this.d.http
      .send({
        method: 'POST',
        url: GRAPH_MEETINGS_URL,
        headers: { authorization: `Bearer ${token}` },
        body: {
          startDateTime: new Date(t).toISOString(),
          endDateTime: new Date(t + HOUR_MS).toISOString(),
          subject: name || 'Meeting',
        },
        maxRetries: 0,
      })
      .catch(() => {
        throw new MeetLinkError(
          'Microsoft Teams could not be reached. Check the connection.',
          'failed',
        );
      });
    const uri = safeExternalUrl(str(rec(res.json).joinWebUrl) ?? '');
    if ((res.status === 201 || res.status === 200) && uri) return { uri, code: null };
    if (res.status === 401) {
      throw new MeetLinkError('Microsoft no longer accepts this sign-in. Sign in again.', 'signin');
    }
    if (res.status === 403) {
      throw new MeetLinkError(
        'Microsoft refused to make a Teams meeting. Teams links need a work or school account with Teams.',
        'not_supported',
      );
    }
    throw new MeetLinkError(`Microsoft Graph answered HTTP ${res.status}.`, 'failed');
  }
}
