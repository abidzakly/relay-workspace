import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import {
  LOCAL_SOURCE_ID,
  LocalMeetingInputSchema,
  MEETINGS_READ_TOOLS,
  MEETINGS_WRITE_TOOLS,
  meetingsToolIsWrite,
  type Meeting,
  type MeetingsToolsProfile,
} from '@relay/shared';
import { z } from 'zod';
import type { AuditWriter } from '../../audit/auditLog';
import { ActionError } from '../actionError';
import { AgentToolGrants, type GrantPersistence } from '../agentToolGrants';
import type { CalendarService } from './calendarService';
import type { MeetingInsights } from './meetingInsights';

type Calendar = Pick<
  CalendarService,
  'people' | 'list' | 'createLink' | 'createMeeting' | 'timeZone' | 'links' | 'findTime'
>;

const DAY = 24 * 3_600_000;
const LIST_MAX = 60;

const TOOLS: Tool[] = [
  {
    name: 'find_people',
    description:
      'People the user can invite, by name or e-mail: people from their meetings and past invitations, then their Google contacts and company directory when allowed. Use the exact e-mail returned.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'A name, part of one, or an e-mail.' } },
      required: ['query'],
    },
  },
  {
    name: 'list_meetings',
    description:
      "Meetings on the user's calendars (and Relay-only ones) between two times. Default: now to 7 days ahead. Times come back in ISO 8601 and in the user's time zone.",
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'ISO 8601 start. Default: now.' },
        to: {
          type: 'string',
          description: 'ISO 8601 end. Default: from + 7 days. At most 31 days.',
        },
      },
    },
  },
  {
    name: 'brief_meeting',
    description:
      "A few points to read before a meeting, from what Relay already knows: open MRs of its guests or on its topic, related Notion cards, and notes kept after earlier meetings like it. Each point may carry a link. Takes the id from list_meetings. Uses the user's AI engine; kept per occurrence unless fresh is true.",
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Meeting id from list_meetings.' },
        fresh: { type: 'boolean', description: 'Make it again instead of the kept one.' },
      },
      required: ['id'],
    },
  },
  {
    name: 'find_time',
    description:
      "Free slots for a meeting of `length` minutes, inside working hours (default 09:00–18:00 on weekdays, in the user's time zone), avoiding every meeting Relay reads and, where their calendars share it, the guests' busy times. Says per guest whether their calendar was read. Use a slot's start in schedule after the user picks one.",
    inputSchema: {
      type: 'object',
      properties: {
        length: { type: 'number', description: 'Minutes, 5–480.' },
        guests: {
          type: 'array',
          items: { type: 'string' },
          description: 'E-mail addresses (from find_people).',
        },
        from: { type: 'string', description: 'ISO 8601 start of the search. Default now.' },
        to: {
          type: 'string',
          description: 'ISO 8601 end of the search. Default a week after from; at most 21 days.',
        },
        dayStart: { type: 'string', description: 'Working day starts, HH:MM. Default 09:00.' },
        dayEnd: { type: 'string', description: 'Working day ends, HH:MM. Default 18:00.' },
        weekends: { type: 'boolean', description: 'Also Saturday and Sunday. Default false.' },
        count: { type: 'number', description: 'How many slots, 1–10. Default 3.' },
      },
      required: ['length'],
    },
  },
  {
    name: 'list_targets',
    description:
      "Where a meeting can be saved (schedule's target: the user's writable calendars, or 'local' = only in Relay, nobody mailed), which accounts can make Meet/Teams links (create_link's maker), and the user's time zone.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'create_link',
    description:
      'Make a Google Meet or Teams link to use any time (no calendar event, nobody invited). Kept in "Your links" on the Meetings page.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'A name to find it by, e.g. "Design sync".' },
        maker: {
          type: 'string',
          description: 'A maker id from list_targets. Default: the first ready one.',
        },
      },
    },
  },
  {
    name: 'start_instant',
    description:
      'Make a link for a call right now and mark it as a live meeting in Relay for an hour. Returns the link for the user to open; opens nothing by itself.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Title of the call. Default: "Instant meeting".' },
        maker: { type: 'string', description: 'A maker id from list_targets.' },
      },
    },
  },
  {
    name: 'schedule',
    description:
      "Put a meeting on a calendar. On an account target the guests get real invitation e-mails from the user's account, and conference 'meet'/'teams' adds a new call link. Confirm every detail with the user first.",
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        start: {
          type: 'string',
          description: 'ISO 8601 with offset, e.g. 2026-12-14T10:00:00+07:00.',
        },
        end: { type: 'string', description: 'ISO 8601. Or give minutes.' },
        minutes: { type: 'number', description: 'Length when end is not given. Default 30.' },
        guests: {
          type: 'array',
          items: { type: 'string' },
          description: 'Exact e-mails (from find_people).',
        },
        target: {
          type: 'string',
          description: "A target id from list_targets. Default: 'local' (Relay only).",
        },
        conference: {
          type: 'string',
          enum: ['none', 'meet', 'teams'],
          description: 'New call link with the event (account targets).',
        },
        joinUrl: { type: 'string', description: 'An existing https call link instead.' },
        place: { type: 'string' },
        notes: { type: 'string', description: 'Description guests see (account targets).' },
      },
      required: ['title', 'start'],
    },
  },
];

const FindArgs = z.object({ query: z.string().trim().min(1).max(200) });
const ListArgs = z.object({ from: z.string().optional(), to: z.string().optional() });
const hhmm = z
  .string()
  .regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'HH:MM')
  .transform((v) => {
    const [h, m] = v.split(':').map(Number);
    return h! * 60 + m!;
  });
const FindTimeArgs = z.object({
  length: z.number().int().min(5).max(480),
  guests: z.array(z.email().max(254).toLowerCase()).max(50).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  dayStart: hhmm.optional(),
  dayEnd: hhmm.optional(),
  weekends: z.boolean().optional(),
  count: z.number().int().min(1).max(10).optional(),
});
const BriefArgs = z.object({ id: z.string().min(1).max(600), fresh: z.boolean().optional() });
const LinkArgs = z.object({
  name: z.string().trim().max(120).optional(),
  maker: z.string().max(60).optional(),
});
const ScheduleArgs = z.object({
  title: z.string().trim().min(1).max(300),
  start: z.string(),
  end: z.string().optional(),
  minutes: z.number().int().positive().max(1440).optional(),
  guests: z.array(z.string()).max(100).default([]),
  target: z.string().max(120).optional(),
  conference: z.enum(['none', 'meet', 'teams']).default('none'),
  joinUrl: z.string().optional(),
  place: z.string().max(200).optional(),
  notes: z.string().max(2000).optional(),
});

class ToolInputError extends Error {}

function when(text: string | undefined, fallback: number): number {
  if (!text) return fallback;
  const t = Date.parse(text);
  if (Number.isNaN(t)) throw new ToolInputError(`"${text}" is not an ISO 8601 time.`);
  return t;
}

function ok(value: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}

function fail(text: string): CallToolResult {
  return { content: [{ type: 'text', text }], isError: true };
}

/**
 * Relay's meetings tools as one agent session sees them. Each session gets its own token, valid while it lives; the
 * token decides whether the acting tools (link, instant call, schedule) exist for it. Reads change nothing. Every act
 * is audited.
 */
export class MeetingsAgentTools {
  private readonly grants: AgentToolGrants;

  constructor(
    private readonly d: {
      calendar: Calendar;
      /** Briefs (absent = brief_meeting answers that it is not available). */
      insights?: Pick<MeetingInsights, 'brief'>;
      audit: AuditWriter;
      /** Loopback address the agent's proxy process calls (`http://127.0.0.1:<port>`). */
      relayUrl: string;
      /** Meetings switched on in Settings → Features. */
      enabled: () => boolean;
      liveSessions: () => Promise<string[]>;
      persist?: GrantPersistence;
      now?: () => number;
    },
  ) {
    this.grants = new AgentToolGrants(d);
  }

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  /** The tools for a new session, or null when Meetings is off. */
  profileFor(want: { write: boolean; relay?: boolean }): MeetingsToolsProfile | null {
    if (!this.d.enabled()) return null;
    return {
      url: this.d.relayUrl,
      token: this.grants.issue(want.write, want.relay ? { relay: true } : {}),
      write: want.write,
      ...(want.relay ? { relay: true } : {}),
    };
  }

  /** The grant behind a token when it opens Relay's own tools (the voice assistant's chat); else a 401/403. */
  async relayGrant(token: string | undefined): Promise<void> {
    const g = await this.grants.check(token);
    if (!g.relay) throw new ActionError(403, 'no_relay_tools', 'This session has no Relay tools.');
  }

  bind(token: string, sessionId: string): void {
    this.grants.bind(token, sessionId);
  }

  revoke(token: string): void {
    this.grants.revoke(token);
  }

  private allowed(name: string, write: boolean): boolean {
    if ((MEETINGS_READ_TOOLS as readonly string[]).includes(name)) return true;
    return write && (MEETINGS_WRITE_TOOLS as readonly string[]).includes(name);
  }

  async list(token: string | undefined): Promise<{ tools: Tool[]; write: boolean }> {
    const g = await this.grants.check(token);
    return { tools: TOOLS.filter((t) => this.allowed(t.name, g.write)), write: g.write };
  }

  async call(
    token: string | undefined,
    name: string,
    args: Record<string, unknown>,
  ): Promise<CallToolResult> {
    const g = await this.grants.check(token);
    if (!this.d.enabled()) return fail('Meetings is switched off in Relay (Settings → Features).');
    if (!this.allowed(name, g.write)) {
      return fail(
        meetingsToolIsWrite(name)
          ? `${name} acts on the user's calendar, and this session may only read meetings. Tell the user what to do on Relay's Meetings page instead.`
          : `${name} is not a meetings tool.`,
      );
    }
    try {
      const result = await this.run(name, args);
      if (meetingsToolIsWrite(name)) this.audited(name, g.sessionId, result, args);
      return result;
    } catch (e) {
      if (e instanceof z.ZodError) {
        return fail(
          `Bad arguments: ${e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
        );
      }
      return fail((e as Error).message);
    }
  }

  private audited(
    name: string,
    sessionId: string | null,
    result: CallToolResult,
    args: Record<string, unknown>,
  ): void {
    this.d.audit.write({
      actor: 'user',
      action: `calendar.agent.${name}`,
      targetType: 'calendar',
      targetId: typeof args.target === 'string' ? args.target : name,
      before: null,
      after: {
        via: 'agent',
        sessionId,
        ok: !result.isError,
        guests: Array.isArray(args.guests) ? args.guests.length : 0,
      },
    });
  }

  private zone(): string {
    return this.d.calendar.timeZone();
  }

  private local(ms: number): string {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: this.zone(),
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(ms);
  }

  private meeting(m: Meeting) {
    return {
      id: m.id,
      title: m.title,
      start: new Date(m.start).toISOString(),
      end: new Date(m.end).toISOString(),
      when: `${this.local(m.start)}–${this.local(m.end).slice(-5)}`,
      joinUrl: m.joinUrl,
      place: m.place ?? null,
      guests: m.guests.map((x) => x.email),
      guestCount: m.guestCount,
      organizer: m.organizer,
      calendar: m.sourceKind,
    };
  }

  private async run(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    const cal = this.d.calendar;
    switch (name) {
      case 'find_people': {
        const { query } = FindArgs.parse(args);
        const r = await cal.people(query.replace(/^@/, ''));
        return ok({
          people: r.people.map((p) => ({ name: p.name, email: p.email, source: p.source })),
          googleContacts:
            r.contacts === 'on'
              ? r.problem
                ? `not searched: ${r.problem}`
                : 'searched'
              : r.contacts === 'allow'
                ? 'not allowed yet (Settings → Calendar → People to invite)'
                : 'not available',
        });
      }
      case 'list_meetings': {
        const a = ListArgs.parse(args);
        const from = when(a.from, this.now());
        const to = Math.min(when(a.to, from + 7 * DAY), from + 31 * DAY);
        const all = cal
          .list()
          .meetings.filter((m) => m.end > from && m.start < to)
          .sort((x, y) => x.start - y.start);
        return ok({
          timeZone: this.zone(),
          meetings: all.slice(0, LIST_MAX).map((m) => this.meeting(m)),
          more: Math.max(0, all.length - LIST_MAX),
        });
      }
      case 'brief_meeting': {
        const a = BriefArgs.parse(args);
        if (!this.d.insights) return fail('Meeting briefs are not available in this Relay.');
        const b = await this.d.insights.brief(a.id, { fresh: a.fresh ?? false });
        return ok({
          points: b.points.map((p) => ({ text: p.text, link: p.url, about: p.label })),
          looked: b.looked,
        });
      }
      case 'find_time': {
        const a = FindTimeArgs.parse(args);
        const from = when(a.from, this.now());
        const r = await cal.findTime({
          length: a.length,
          guests: a.guests ?? [],
          from,
          ...(a.to ? { to: when(a.to, from) } : {}),
          timeZone: this.zone(),
          dayStart: a.dayStart ?? 9 * 60,
          dayEnd: a.dayEnd ?? 18 * 60,
          weekends: a.weekends ?? false,
          count: a.count ?? 3,
        });
        return ok({
          timeZone: this.zone(),
          slots: r.slots.map((x) => ({
            start: new Date(x.start).toISOString(),
            end: new Date(x.end).toISOString(),
            when: `${this.local(x.start)}–${this.local(x.end).slice(-5)}`,
            backToBack: x.tight,
          })),
          guests: r.guests,
          guestCalendars:
            r.freebusy === 'allow'
              ? "Guests' busy times are not read yet: the user can allow it in Relay (Meetings → Find a time → Allow)."
              : null,
        });
      }
      case 'list_targets': {
        const l = cal.list();
        return ok({
          timeZone: this.zone(),
          targets: l.targets.map((t) => ({
            id: t.id,
            label: t.label ?? t.account ?? t.id,
            account: t.account,
            mailsGuests: t.id !== LOCAL_SOURCE_ID,
          })),
          makers: cal.links.makers().map((m) => ({
            id: m.id,
            provider: m.provider,
            account: m.account,
            ready: m.ready,
          })),
        });
      }
      case 'create_link':
      case 'start_instant': {
        const a = LinkArgs.parse(args);
        const makers = cal.links.makers();
        const maker = a.maker ?? makers.find((m) => m.ready)?.id;
        if (!maker) {
          return fail(
            'No account can make links yet. Ask the user to allow it under Settings → Calendar → Meeting links.',
          );
        }
        const made = await cal.createLink({
          maker,
          name: a.name ?? null,
          instant: name === 'start_instant',
          title: a.name ?? 'Instant meeting',
          timeZone: this.zone(),
        });
        return ok({ link: made.link.uri, code: made.link.code, account: made.link.account });
      }
      case 'schedule': {
        const a = ScheduleArgs.parse(args);
        const start = when(a.start, 0);
        const end = a.end ? when(a.end, 0) : start + (a.minutes ?? 30) * 60_000;
        const guests = a.guests.map((x) => x.trim().toLowerCase());
        const bad = guests.filter((x) => !z.email().safeParse(x).success);
        if (bad.length > 0) {
          return fail(`Not e-mail addresses: ${bad.join(', ')}. Resolve names with find_people.`);
        }
        const target = a.target ?? LOCAL_SOURCE_ID;
        const meeting = LocalMeetingInputSchema.parse({
          title: a.title,
          start,
          end,
          timeZone: this.zone(),
          joinUrl: a.joinUrl ?? null,
          place: a.place ?? null,
          notes: a.notes ?? null,
          repeat: null,
          guests,
          conference: target === LOCAL_SOURCE_ID ? 'none' : a.conference,
        });
        const c = await cal.createMeeting({ target, meeting });
        return ok({
          saved: target === LOCAL_SOURCE_ID ? 'in Relay only (nobody was mailed)' : target,
          when: `${this.local(start)}–${this.local(end).slice(-5)} (${this.zone()})`,
          joinUrl: c.joinUrl,
          linkPending: c.linkPending,
          invited: c.invited,
          openInCalendar: c.htmlLink,
        });
      }
      default:
        return fail(`${name} is not a meetings tool.`);
    }
  }
}
