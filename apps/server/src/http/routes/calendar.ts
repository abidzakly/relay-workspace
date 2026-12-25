import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  LocalMeetingBatchSchema,
  MeetingAgendaRequestSchema,
  FindTimeRequestSchema,
  MeetingBriefRequestSchema,
  MeetingFollowupRequestSchema,
  MeetingImportRequestSchema,
  MeetingMessageRequestSchema,
  MeetingQuickRequestSchema,
  AccountMeetingEditSchema,
  LocalMeetingCreateSchema,
  LocalMeetingInputSchema,
  CalendarFeedCreateSchema,
  CalendarAccountConnectSchema,
  CalendarAccountUpdateSchema,
  CalendarFeedUpdateSchema,
  CalendarConfigUpdateSchema,
  MeetingPresenceBodySchema,
  MeetingPriorityBodySchema,
  MeetLinkCreateSchema,
  MeetLinkUpdateSchema,
  type MeetLinksView,
} from '@relay/shared';
import type { AuditWriter } from '../../audit/auditLog';
import { OAuthStateError, type CalendarService } from '../../services/calendar/calendarService';
import { GoogleError } from '../../services/calendar/googleCalendar';
import { AccountError } from '../../services/calendar/googleAccounts';
import { FeedError } from '../../services/calendar/icsFeeds';
import { LocalMeetingError } from '../../services/calendar/localMeetings';
import { ImportError, parseImport } from '../../services/calendar/meetingImport';
import {
  AssistError,
  meetingAgenda,
  meetingMessage,
  quickMeeting,
} from '../../services/calendar/meetingAssist';
import { MeetLinkError } from '../../services/calendar/meetLinks';
import { AiError } from '../../services/ai/provider';
import type { AiService } from '../../services/ai/aiService';
import type { MeetingInsights } from '../../services/calendar/meetingInsights';
import { HttpError, parseWith } from '../errors';

const DismissBody = z.object({
  id: z.string().min(1).max(600),
  dismissed: z.boolean().default(true),
});
const FeedParams = z.object({ id: z.string().regex(/^[0-9a-f]{12}$/) });
const EventQuery = z.object({ id: z.string().min(1).max(600) });
const PeopleQuery = z.object({ q: z.string().max(200).default('') });
const LocalParams = z.object({ id: z.string().regex(/^[0-9a-f]{16}$/) });
const LocalDeleteQuery = z.object({ occurrence: z.coerce.number().int().positive().optional() });
const CallbackQuery = z.object({
  code: z.string().min(1).max(2048).optional(),
  state: z.string().min(1).max(200).optional(),
  error: z.string().max(200).optional(),
});

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The page Google's redirect lands on. No script (CSP): it only says what happened and links back. */
function callbackPage(ok: boolean, message: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Relay · Google Calendar</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f3ee;color:#121212;font:15px/1.5 'Inter Tight',system-ui,sans-serif">
<main style="max-width:26rem;padding:2rem;text-align:center">
<p style="margin:0 0 .5rem;font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:${ok ? '#3f3aa8' : '#a8261c'}">${ok ? 'Connected' : 'Not connected'}</p>
<h1 style="margin:0 0 .75rem;font-size:22px;letter-spacing:-.02em">${escapeHtml(message)}</h1>
<p style="margin:0 0 1.5rem;color:#5b5a55">${ok ? 'You can close this tab. Relay now watches your meetings.' : 'Go back to Relay and try again.'}</p>
<a href="/settings#google" style="color:inherit">Back to Relay settings</a>
</main></body></html>`;
}

/** The page Microsoft's sign-in lands on. */
function msPage(ok: boolean, message: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Relay · Microsoft</title></head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f3ee;color:#121212;font:15px/1.5 system-ui,sans-serif">
<main style="max-width:26rem;padding:2rem;text-align:center">
<p style="margin:0 0 .5rem;font-size:11px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:${ok ? '#3f3aa8' : '#a8261c'}">${ok ? 'Microsoft connected' : 'Not connected'}</p>
<h1 style="margin:0 0 .75rem;font-size:22px">${escapeHtml(message)}</h1>
<p style="margin:0 0 1.5rem;color:#5b5a55">${ok ? 'You can close this tab. Relay already shows the account.' : 'Go back to Relay and try again.'}</p>
<a href="/settings#calendar-accounts" style="color:inherit">Back to Relay settings</a>
</main></body></html>`;
}

/**
 * Google Calendar (private listener; CSRF + Host checks apply to every write):
 *  GET  /api/calendar/status               connection + settings (never a secret)
 *  PUT  /api/calendar/config               client id / secret, calendars, lead time
 *  POST /api/calendar/connect              -> { url } of Google's consent page
 *  GET  /api/calendar/oauth/callback       Google's redirect (a plain GET, checked by its one-time `state`)
 *  POST /api/calendar/disconnect           forget (and revoke) the refresh token
 *  GET  /api/calendar/meetings             today's meetings for the floating alert
 *  POST /api/calendar/refresh              re-read Google now
 *  POST /api/calendar/meetings/dismiss     { id, dismissed } local only
 *  POST /api/calendar/meetings/priority    { id, calendarId, seriesId, scope, level } local only
 *  POST /api/calendar/meetings/presence    { id, status: joined | here | ended | null } local only
 *  GET  /api/calendar/feeds                calendar feeds (iCal links; the link itself is never returned)
 *  POST /api/calendar/feeds                { label, url, color } read once, kept only when it is a calendar
 *  PUT  /api/calendar/feeds/:id            { label?, url?, color?, enabled? }
 *  DELETE /api/calendar/feeds/:id
 *  GET  /api/calendar/accounts             extra Google accounts (never a token)
 *  POST /api/calendar/accounts/connect     { write, accountId? } -> { url } of Google's sign-in page
 *  GET  /api/calendar/accounts/:id/calendars   the account's calendars, for its checklist
 *  PUT  /api/calendar/accounts/:id         { calendarIds?, color? }
 *  DELETE /api/calendar/accounts/:id       forget (and revoke) it
 *  GET  /api/calendar/microsoft/callback   Microsoft's redirect (a plain GET, checked by its one-time `state`)
 *  GET  /api/calendar/local                meetings added in Relay (their definitions, for editing)
 *  POST /api/calendar/local                { meeting, target } add one (target: `local` or a writable account)
 *  PUT  /api/calendar/local/:id            the meeting, edited
 *  DELETE /api/calendar/local/:id?occurrence=<start>   the whole meeting, or one occurrence of a repeating one
 *  POST /api/calendar/local/batch          { meetings, target } save several (an import)
 *  POST /api/calendar/import/parse         { text, images, ics, timeZone } -> drafts (nothing saved)
 *  GET  /api/calendar/links                who can make meeting links, and "Your links"
 *  POST /api/calendar/links                { maker, name, instant, title, timeZone } -> { link, meetingId }
 *  PUT  /api/calendar/links/:id            { name } rename
 *  DELETE /api/calendar/links/:id          forget it (in Relay only)
 */
const MeetingIdQuerySchema = z.object({ id: z.string().min(1).max(600) });

export function registerCalendarRoutes(
  app: FastifyInstance,
  deps: {
    calendar: CalendarService;
    audit: AuditWriter;
    ai?: AiService | undefined;
    insights?: MeetingInsights | undefined;
  },
): void {
  const { calendar } = deps;
  const audit = (action: string, after: unknown = null) =>
    deps.audit.write({
      actor: 'user',
      action,
      targetType: 'settings',
      targetId: 'calendar',
      before: null,
      after,
    });

  app.get('/api/calendar/status', async () => calendar.status());

  // The account's calendars (ids and names), so they are ticked instead of typed. Read-only.
  app.get('/api/calendar/calendars', async () => {
    try {
      return await calendar.calendars();
    } catch (e) {
      if (e instanceof GoogleError) throw new HttpError(502, 'calendar_list_failed', e.message);
      throw e;
    }
  });

  app.put('/api/calendar/config', async (req) => {
    const body = parseWith(CalendarConfigUpdateSchema, req.body);
    const status = await calendar.saveConfig(body);
    audit('calendar.configSaved', { calendarIds: status.config.calendarIds });
    return status;
  });

  app.post('/api/calendar/connect', async () => {
    try {
      return { url: calendar.beginConnect() };
    } catch (e) {
      if (e instanceof OAuthStateError) throw new HttpError(422, 'calendar_not_ready', e.message);
      throw e;
    }
  });

  app.get('/api/calendar/oauth/callback', async (req, reply) => {
    const q = parseWith(CallbackQuery, req.query);
    void reply.type('text/html; charset=utf-8');
    if (q.error || !q.code || !q.state) {
      return callbackPage(
        false,
        q.error === 'access_denied' ? 'You declined access.' : 'Google did not sign you in.',
      );
    }
    try {
      const { email } = await calendar.completeConnect(q.code, q.state);
      audit('calendar.connected', { email });
      return callbackPage(true, email ? `Signed in as ${email}` : 'Google Calendar connected');
    } catch (e) {
      void reply.code(400);
      const msg =
        e instanceof OAuthStateError || e instanceof GoogleError
          ? e.message
          : 'Something went wrong while connecting.';
      return callbackPage(false, msg);
    }
  });

  app.post('/api/calendar/disconnect', async () => {
    const status = await calendar.disconnect();
    audit('calendar.disconnected');
    return status;
  });

  app.get('/api/calendar/meetings', async () => calendar.list());

  app.post('/api/calendar/refresh', async () => {
    await calendar.refreshAll();
    return calendar.list();
  });

  app.post('/api/calendar/meetings/dismiss', async (req) => {
    const { id, dismissed } = parseWith(DismissBody, req.body);
    return calendar.dismiss(id, dismissed);
  });

  app.post('/api/calendar/meetings/presence', async (req) => {
    const body = parseWith(MeetingPresenceBodySchema, req.body);
    return calendar.setPresence(body);
  });

  app.post('/api/calendar/meetings/priority', async (req) => {
    const body = parseWith(MeetingPriorityBodySchema, req.body);
    const list = calendar.setPriority(body);
    audit('calendar.priority', { scope: body.scope, level: body.level });
    return list;
  });

  const feedError = (e: unknown): never => {
    if (e instanceof FeedError) throw new HttpError(422, 'calendar_feed_failed', e.message);
    throw e;
  };

  app.get('/api/calendar/feeds', async () => calendar.feeds.list());

  app.post('/api/calendar/feeds', async (req) => {
    const body = parseWith(CalendarFeedCreateSchema, req.body);
    const list = await calendar.feeds.add(body).catch(feedError);
    audit('calendar.feedAdded', { label: body.label });
    return list;
  });

  app.put('/api/calendar/feeds/:id', async (req) => {
    const { id } = parseWith(FeedParams, req.params);
    const body = parseWith(CalendarFeedUpdateSchema, req.body);
    const list = await calendar.feeds.update(id, body).catch(feedError);
    audit('calendar.feedChanged', { id, url: body.url !== undefined, enabled: body.enabled });
    return list;
  });

  app.delete('/api/calendar/feeds/:id', async (req) => {
    const { id } = parseWith(FeedParams, req.params);
    const list = calendar.feeds.remove(id);
    audit('calendar.feedRemoved', { id });
    return list;
  });

  const AccountParams = z.object({ id: z.string().regex(/^[0-9a-f]{12}$/) });
  const accountsOf = () => {
    if (!calendar.accounts) {
      throw new HttpError(422, 'calendar_account_failed', 'Google sign-in is not set up in .env.');
    }
    return calendar.accounts;
  };
  const accountError = (e: unknown): never => {
    if (e instanceof AccountError) throw new HttpError(422, 'calendar_account_failed', e.message);
    if (e instanceof GoogleError) throw new HttpError(422, 'calendar_account_failed', e.message);
    throw e;
  };

  /** The service that holds an account id (Google or Microsoft). */
  const ownerOf = (id: string) => {
    if (calendar.microsoft.has(id)) return calendar.microsoft;
    return accountsOf();
  };

  const allAccounts = () => ({
    accounts: [...(calendar.accounts?.list() ?? []), ...calendar.microsoft.list()],
    providers: {
      google: calendar.accounts?.available() ?? false,
      microsoft: calendar.microsoft.available(),
      microsoftRedirectUri: calendar.microsoft.redirectUri(),
    },
  });

  app.get('/api/calendar/accounts', async () => allAccounts());

  app.post('/api/calendar/accounts/connect', async (req) => {
    const body = parseWith(CalendarAccountConnectSchema, req.body ?? {});
    try {
      const o = { write: body.write, meet: body.meet, accountId: body.accountId };
      return {
        url: body.provider === 'microsoft' ? calendar.microsoft.begin(o) : accountsOf().begin(o),
      };
    } catch (e) {
      return accountError(e);
    }
  });

  app.get('/api/calendar/microsoft/callback', async (req, reply) => {
    const q = parseWith(
      z.object({
        code: z.string().max(4096).optional(),
        state: z.string().max(200).optional(),
        error: z.string().max(200).optional(),
      }),
      req.query,
    );
    void reply.type('text/html; charset=utf-8');
    if (q.error || !q.code || !q.state) {
      return msPage(
        false,
        q.error === 'access_denied' ? 'You declined access.' : 'Microsoft did not sign you in.',
      );
    }
    try {
      const { account } = await calendar.microsoft.finish(q.code, q.state);
      audit('calendar.accountConnected', { provider: 'microsoft', account });
      return msPage(true, account ? `Signed in as ${account}` : 'Microsoft connected');
    } catch (e) {
      void reply.code(400);
      return msPage(
        false,
        e instanceof AccountError ? e.message : 'Something went wrong while connecting.',
      );
    }
  });

  app.get('/api/calendar/accounts/:id/calendars', async (req) => {
    const { id } = parseWith(AccountParams, req.params);
    return ownerOf(id).calendars(id).catch(accountError);
  });

  app.put('/api/calendar/accounts/:id', async (req) => {
    const { id } = parseWith(AccountParams, req.params);
    const body = parseWith(CalendarAccountUpdateSchema, req.body);
    try {
      ownerOf(id).update(id, body);
      audit('calendar.accountChanged', { id, calendars: body.calendarIds?.length ?? null });
      return allAccounts();
    } catch (e) {
      return accountError(e);
    }
  });

  app.delete('/api/calendar/accounts/:id', async (req) => {
    const { id } = parseWith(AccountParams, req.params);
    await ownerOf(id).remove(id);
    audit('calendar.accountRemoved', { id });
    return allAccounts();
  });

  const localError = (e: unknown): never => {
    if (e instanceof LocalMeetingError) throw new HttpError(e.status, 'meeting_invalid', e.message);
    throw e;
  };

  const LinkParams = z.object({ id: z.string().regex(/^[0-9a-f]{12}$/) });
  const linkError = (e: unknown): never => {
    if (e instanceof MeetLinkError) throw new HttpError(422, `meet_link_${e.code}`, e.message);
    throw e;
  };
  const linksView = (): MeetLinksView => ({
    makers: calendar.links.makers(),
    links: calendar.links.list(),
  });

  app.get('/api/calendar/links', async () => linksView());

  app.post('/api/calendar/links', async (req) => {
    const body = parseWith(MeetLinkCreateSchema, req.body ?? {});
    try {
      const made = await calendar.createLink(body);
      audit('calendar.linkMade', { provider: made.link.provider, instant: body.instant });
      return made;
    } catch (e) {
      return linkError(e);
    }
  });

  app.put('/api/calendar/links/:id', async (req) => {
    const { id } = parseWith(LinkParams, req.params);
    const body = parseWith(MeetLinkUpdateSchema, req.body);
    try {
      calendar.links.rename(id, body.name);
      return linksView();
    } catch (e) {
      return linkError(e);
    }
  });

  app.delete('/api/calendar/links/:id', async (req) => {
    const { id } = parseWith(LinkParams, req.params);
    calendar.links.forget(id);
    return linksView();
  });

  app.get('/api/calendar/local', async () => calendar.local.list());

  app.post('/api/calendar/local', async (req) => {
    const body = parseWith(LocalMeetingCreateSchema, req.body);
    const created = await calendar.createMeeting(body).catch(localError);
    audit('calendar.meetingAdded', {
      target: body.target,
      repeat: body.meeting.repeat !== null,
      guests: body.meeting.guests.length,
      conference: body.meeting.conference,
    });
    return { ...calendar.list(), created };
  });

  app.put('/api/calendar/events', async (req) => {
    const body = parseWith(AccountMeetingEditSchema, req.body);
    const created = await calendar.editAccountMeeting(body).catch(localError);
    audit('calendar.eventChanged', { guests: body.guests.length });
    return { ...calendar.list(), created };
  });

  app.delete('/api/calendar/events', async (req) => {
    const { id } = parseWith(EventQuery, req.query);
    await calendar.cancelAccountMeeting(id).catch(localError);
    audit('calendar.eventCancelled', {});
    return calendar.list();
  });

  // The Meet transcript of an ended call, for its follow-up. Read-only.
  app.get('/api/calendar/transcript', async (req) => {
    const { id } = parseWith(MeetingIdQuerySchema, req.query);
    return calendar.transcript(id);
  });

  // Free slots for you and, where their calendars share it, your guests. Read-only.
  app.post('/api/calendar/find-time', async (req) =>
    calendar.findTime(parseWith(FindTimeRequestSchema, req.body)),
  );

  app.get('/api/calendar/people/status', async () => calendar.peopleStatus());

  app.get('/api/calendar/people', async (req) => {
    const { q } = parseWith(PeopleQuery, req.query);
    return calendar.people(q);
  });

  app.put('/api/calendar/local/:id', async (req) => {
    const { id } = parseWith(LocalParams, req.params);
    const meeting = parseWith(LocalMeetingInputSchema, req.body);
    try {
      calendar.local.update(id, meeting);
    } catch (e) {
      localError(e);
    }
    return calendar.list();
  });

  app.delete('/api/calendar/local/:id', async (req) => {
    const { id } = parseWith(LocalParams, req.params);
    const { occurrence } = parseWith(LocalDeleteQuery, req.query);
    calendar.local.remove(id, occurrence);
    audit('calendar.meetingRemoved', { occurrence: occurrence !== undefined });
    return calendar.list();
  });

  app.post('/api/calendar/local/batch', async (req) => {
    const body = parseWith(LocalMeetingBatchSchema, req.body);
    const n = await calendar.createMeetings(body).catch(localError);
    audit('calendar.meetingsImported', { target: body.target, count: n });
    return calendar.list();
  });

  const AI_STATUS: Record<AiError['code'], number> = {
    ai_unavailable: 409,
    ai_bad_output: 502,
    ai_failed: 502,
    ai_refused: 422,
  };

  const assisted = async <T>(job: () => Promise<T>): Promise<T> => {
    try {
      return await job();
    } catch (e) {
      if (e instanceof AssistError) throw new HttpError(422, 'assist_failed', e.message);
      if (e instanceof AiError) throw new HttpError(AI_STATUS[e.code], e.code, e.message);
      throw e;
    }
  };

  app.post('/api/calendar/quick', async (req) => {
    const body = parseWith(MeetingQuickRequestSchema, req.body);
    return assisted(() =>
      quickMeeting(body, { ai: deps.ai, people: (q) => calendar.people(q), now: Date.now() }),
    );
  });

  app.post('/api/calendar/agenda', async (req) => {
    const body = parseWith(MeetingAgendaRequestSchema, req.body);
    return assisted(() => meetingAgenda(body, { ai: deps.ai }));
  });

  app.post('/api/calendar/message', async (req) => {
    const body = parseWith(MeetingMessageRequestSchema, req.body);
    return assisted(() => meetingMessage(body, { ai: deps.ai }));
  });

  const insights = () => {
    if (!deps.insights) throw new HttpError(404, 'not_available', 'Meeting briefs are not set up.');
    return deps.insights;
  };

  app.post('/api/calendar/brief', async (req) => {
    const body = parseWith(MeetingBriefRequestSchema, req.body);
    return assisted(() =>
      insights().brief(body.id, {
        timeZone: body.timeZone,
        fresh: body.fresh,
        progressId: body.progressId,
      }),
    );
  });

  /** The brief kept for an occurrence, or null: shown again without asking the AI. */
  app.get('/api/calendar/brief', async (req) => {
    const { id } = parseWith(MeetingIdQuerySchema, req.query);
    return { brief: insights().keptBrief(id) };
  });

  app.post('/api/calendar/followup', async (req) => {
    const body = parseWith(MeetingFollowupRequestSchema, req.body);
    return assisted(() => insights().followup(body));
  });

  /** The last follow-up made for a meeting, or null. */
  app.get('/api/calendar/followup', async (req) => {
    const { id } = parseWith(MeetingIdQuerySchema, req.query);
    return { followup: insights().followupOf(id) };
  });

  // Screenshots are large: up to 3 images of a few MB each, as base64.
  app.post('/api/calendar/import/parse', { bodyLimit: 20 * 1024 * 1024 }, async (req) => {
    const body = parseWith(MeetingImportRequestSchema, req.body);
    try {
      return await parseImport(body, { ai: deps.ai, now: Date.now() });
    } catch (e) {
      if (e instanceof ImportError) throw new HttpError(422, 'import_failed', e.message);
      if (e instanceof AiError) throw new HttpError(AI_STATUS[e.code], e.code, e.message);
      throw e;
    }
  });
}
