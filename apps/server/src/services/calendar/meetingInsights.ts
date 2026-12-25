import type {
  Card,
  InboxMr,
  Meeting,
  MeetingBrief,
  MeetingBriefPoint,
  MeetingFollowup,
  MeetingAiStage,
  MeetingFollowupRequest,
} from '@relay/shared';
import type { EventBus } from '../../sync/eventBus';
import type { Logger } from '../../util/logger';
import type { ConfigStore } from '../../config/store';
import type { AiService } from '../ai/aiService';
import type { Notifier } from '../notifier';
import type { CalendarService } from './calendarService';
import { AssistError } from './meetingAssist';
import { validZone, wallAt, zonedEpoch } from './zoned';

/** Follow-ups kept for later briefs (state key; not a migration). */
const FOLLOWUPS_KEY = 'calendar.followups';
const FOLLOWUPS_MAX = 40;
/** The day the morning look-ahead went out, `YYYY-MM-DD` in the calendar's zone. */
const DAY_PUSH_KEY = 'calendar.dayPush';
/** The look-ahead goes out at the first check from this hour, and not after `DAY_PUSH_LAST_HOUR`. */
const DAY_PUSH_HOUR = 7;
const DAY_PUSH_LAST_HOUR = 11;
const TICK_MS = 60_000;
const BRIEFS_MAX = 100;
const MRS_MAX = 8;
const CARDS_MAX = 6;
/** Working hours the look-ahead looks for free time in. */
const WORK_START = 9;
const WORK_END = 18;
const FREE_MIN_MS = 60 * 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** Words that say nothing about what a meeting is about. */
const STOP = new Set([
  'meeting',
  'meet',
  'sync',
  'call',
  'weekly',
  'daily',
  'monthly',
  'with',
  'and',
  'the',
  'for',
  'about',
  'review',
  'update',
  'catch',
  'standup',
  'stand',
  'rapat',
  'dengan',
  'sama',
  'untuk',
  'bareng',
  'mingguan',
  'harian',
]);

const fold = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** The words of a title worth matching on. */
function topicWords(s: string): Set<string> {
  return new Set(
    fold(s)
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4 && !STOP.has(w)),
  );
}

/** Handles a guest may go by in GitLab or Notion: the e-mail's local part, its pieces, the words of the name. */
function guestHandles(m: Pick<Meeting, 'guests'>): { local: string; bits: string[] }[] {
  return m.guests.map((g) => {
    const local = fold(g.email.split('@')[0] ?? '');
    const bits = [
      ...local.split(/[._-]+/),
      ...fold(g.name ?? '')
        .split(/\s+/)
        .filter(Boolean),
    ].filter((b) => b.length >= 3);
    return { local, bits: [...new Set(bits)] };
  });
}

function isGuest(
  name: string | null | undefined,
  handles: ReturnType<typeof guestHandles>,
): boolean {
  if (!name) return false;
  const u = fold(name);
  if (u.length < 3) return false;
  return handles.some(
    (h) => h.local === u || h.bits.includes(u) || (u.length >= 4 && h.local.includes(u)),
  );
}

const overlap = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length;

const ymd = (w: { year: number; month: number; day: number }) =>
  `${w.year}-${String(w.month).padStart(2, '0')}-${String(w.day).padStart(2, '0')}`;

/** Earlier notes are kept per series, or per title for one-off meetings with the same name. */
const notesKey = (m: { seriesId?: string | null; title: string }) =>
  m.seriesId ? `series:${m.seriesId}` : `title:${fold(m.title)}`;

interface KeptFollowup extends MeetingFollowup {
  key: string;
  start: number;
}

export interface MeetingInsightsDeps {
  calendar: Pick<CalendarService, 'list' | 'timeZone'>;
  config: Pick<ConfigStore, 'getState' | 'setState' | 'getGlobalStored'>;
  /** The AI service, when one is set up (its engine may still be `none`). */
  ai: AiService | undefined;
  /** Open MRs Relay has cached, ranked by "needs your action". */
  mrs: () => InboxMr[];
  /** Notion cards Relay has cached. */
  cards: () => Card[];
  notifier?: Pick<Notifier, 'notifyCockpit'>;
  /** Where a brief's or follow-up's steps go as `meeting.ai.progress`, when its request carried a `progressId`. */
  bus?: Pick<EventBus, 'emit'>;
  /** Meetings switched on in Settings → Features. */
  enabled: () => boolean;
  log: Logger;
  now?: () => number;
}

/**
 * The AI around a meeting that needs more than the meeting itself: a brief before it (from the MRs, cards and earlier
 * notes Relay already holds), a follow-up after it, and a morning push about the day. Every answer is a draft or a
 * notice: nothing is sent to guests or changed anywhere.
 */
export class MeetingInsights {
  private readonly briefs = new Map<string, MeetingBrief>();
  private timer: NodeJS.Timeout | undefined;
  private pushing = false;

  constructor(private readonly d: MeetingInsightsDeps) {}

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.dayTick(), TICK_MS);
    this.timer.unref?.();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Reports one step to the page that asked; nothing when it did not ask. */
  private step(
    progressId: string | undefined,
    stage: MeetingAiStage,
    n: { count?: number; of?: number; detail?: string } = {},
  ): void {
    if (!progressId || !this.d.bus) return;
    this.d.bus.emit({ type: 'meeting.ai.progress', progressId, stage, ...n });
  }

  private ai(): AiService {
    if (!this.d.ai) throw new AssistError('No AI engine is set up.');
    return this.d.ai;
  }

  private zone(tz?: string): string {
    if (tz && validZone(tz)) return tz;
    const z = this.d.calendar.timeZone();
    return validZone(z) ? z : 'UTC';
  }

  private when(m: { start: number; end: number }, tz: string): string {
    const f = (ms: number, o: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...o }).format(ms);
    return `${f(m.start, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}–${f(m.end, { hour: '2-digit', minute: '2-digit' })} (${tz})`;
  }

  meeting(id: string): Meeting | undefined {
    const l = this.d.calendar.list();
    return [...l.meetings, ...l.ended].find((m) => m.id === id);
  }

  // ───────────────────────────── brief ─────────────────────────────

  /** The brief kept for this occurrence, without making one. */
  keptBrief(id: string): MeetingBrief | null {
    const m = this.meeting(id);
    return m ? (this.briefs.get(`${m.id}:${m.start}`) ?? null) : null;
  }

  async brief(
    id: string,
    opts: { timeZone?: string; fresh?: boolean; progressId?: string } = {},
  ): Promise<MeetingBrief> {
    const m = this.meeting(id);
    if (!m) throw new AssistError('That meeting is not on the calendars Relay reads.');
    const cacheKey = `${m.id}:${m.start}`;
    const kept = this.briefs.get(cacheKey);
    if (kept && !opts.fresh) return kept;
    const ai = this.ai();
    const tz = this.zone(opts.timeZone);
    const pid = opts.progressId;
    this.step(pid, 'meeting', { count: m.guests.length });
    const ctx = this.context(m);
    this.step(pid, 'mrs', { count: ctx.mrs, of: ctx.mrsOf });
    this.step(pid, 'cards', { count: ctx.cards, of: ctx.cardsOf });
    this.step(pid, 'notes', { count: ctx.notes ? 1 : 0 });
    this.step(pid, 'ai');
    const { output, generatedBy } = await ai.run(
      'meeting-brief',
      {
        title: m.title,
        when: this.when(m, tz),
        guests:
          m.guests.length > 0
            ? m.guests.map((g) => (g.name ? `${g.name} <${g.email}>` : g.email)).join(', ')
            : '(none listed)',
        context: ctx.text || '(nothing found)',
      },
      opts.fresh ? { fresh: true } : {},
    );
    const points: MeetingBriefPoint[] = output.points
      .map((p) => {
        const text = p.text.trim().slice(0, 400);
        const ref = ctx.refs.get(p.ref.trim().toUpperCase());
        return ref ? { text, ...ref } : { text, kind: null, url: null, label: null };
      })
      .filter((p) => p.text !== '')
      .slice(0, 8);
    this.step(pid, 'links', { count: points.filter((p) => p.url).length });
    const brief: MeetingBrief = {
      points,
      madeAt: this.now(),
      generatedBy,
      looked: { mrs: ctx.mrs, cards: ctx.cards, notes: ctx.notes },
    };
    this.briefs.set(cacheKey, brief);
    if (this.briefs.size > BRIEFS_MAX) this.briefs.delete(this.briefs.keys().next().value!);
    this.step(pid, 'done');
    return brief;
  }

  /** What Relay knows that may bear on the meeting, as numbered lines for the prompt. */
  private context(m: Meeting): {
    text: string;
    refs: Map<string, Omit<MeetingBriefPoint, 'text'>>;
    mrs: number;
    mrsOf: number;
    cards: number;
    cardsOf: number;
    notes: boolean;
  } {
    const handles = guestHandles(m);
    const topic = topicWords(m.title);
    const refs = new Map<string, Omit<MeetingBriefPoint, 'text'>>();
    const lines: string[] = [];

    let mrs: InboxMr[] = [];
    let mrsOf = 0;
    try {
      const open = this.d.mrs().filter((r) => r.state === 'opened' || r.state === 'locked');
      mrsOf = open.length;
      mrs = open
        .map((r) => {
          const people =
            (isGuest(r.author, handles) ? 2 : 0) +
            (r.reviewers.some((x) => isGuest(x.username, handles)) ? 2 : 0);
          return { r, score: people + overlap(topic, topicWords(r.title)) };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || a.r.action.rank - b.r.action.rank)
        .slice(0, MRS_MAX)
        .map((x) => x.r);
    } catch (e) {
      this.d.log.debug({ err: (e as Error).message }, 'meeting brief: MRs unavailable');
    }
    mrs.forEach((r, i) => {
      const id = `M${i + 1}`;
      refs.set(id, { kind: 'mr', url: r.webUrl, label: `!${r.iid}` });
      const bits = [
        `${id}: MR !${r.iid} "${r.title}" in ${r.repoName}`,
        `author ${r.author ?? 'unknown'}`,
        r.reviewers.length > 0
          ? `reviewers ${r.reviewers.map((x) => `${x.username}${x.approved ? ' (approved)' : ''}`).join(', ')}`
          : null,
        `status: ${r.action.label}${r.action.yours ? ' (waits on the user)' : ''}`,
        r.headPipeline ? `pipeline ${r.headPipeline.status}` : null,
        r.hasConflicts ? 'has conflicts' : null,
      ].filter(Boolean);
      lines.push(bits.join('; '));
    });

    let cards: Card[] = [];
    let cardsOf = 0;
    try {
      const live = this.d.cards().filter((c) => !c.archived && !/archiv/i.test(c.status ?? ''));
      cardsOf = live.length;
      cards = live
        .map((c) => {
          const words = overlap(topic, topicWords(c.title));
          // A guest's card counts only when it is also about the topic: people own many cards.
          const theirs = c.assignees.some((a) => isGuest(a.split(/\s+/)[0], handles));
          return { c, score: words > 0 ? words + (theirs ? 1 : 0) : 0 };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || b.c.lastEditedAt - a.c.lastEditedAt)
        .slice(0, CARDS_MAX)
        .map((x) => x.c);
    } catch (e) {
      this.d.log.debug({ err: (e as Error).message }, 'meeting brief: cards unavailable');
    }
    cards.forEach((c, i) => {
      const id = `C${i + 1}`;
      refs.set(id, { kind: 'card', url: c.url, label: c.title.slice(0, 80) });
      lines.push(
        `${id}: card "${c.title}"; status ${c.status ?? 'none'}${c.assignees.length > 0 ? `; assignees ${c.assignees.join(', ')}` : ''}${c.estimationEnd ? `; due ${c.estimationEnd.slice(0, 10)}` : ''}`,
      );
    });

    const before = this.keptFollowups()
      .filter((f) => f.key === notesKey(m) && f.start < m.start)
      .sort((a, b) => b.start - a.start)[0];
    if (before) {
      refs.set('P', { kind: 'notes', url: null, label: before.title });
      lines.push(
        [
          `P: after "${before.title}" on ${new Date(before.start).toISOString().slice(0, 10)}: ${before.summary}`,
          before.decisions.length > 0 ? `Decisions: ${before.decisions.join(' | ')}` : null,
          before.actions.length > 0
            ? `Actions: ${before.actions.map((a) => `${a.text}${a.owner ? ` (${a.owner})` : ''}${a.due ? ` by ${a.due}` : ''}`).join(' | ')}`
            : null,
        ]
          .filter(Boolean)
          .join('\n'),
      );
    }
    return {
      text: lines.join('\n'),
      refs,
      mrs: mrs.length,
      mrsOf,
      cards: cards.length,
      cardsOf,
      notes: !!before,
    };
  }

  // ───────────────────────────── follow-up ─────────────────────────────

  private keptFollowups(): KeptFollowup[] {
    return this.d.config.getState<KeptFollowup[]>(FOLLOWUPS_KEY) ?? [];
  }

  /** The last follow-up made for this meeting, if any. */
  followupOf(id: string): MeetingFollowup | null {
    const f = this.keptFollowups().find((x) => x.id === id);
    if (!f) return null;
    const { key: _k, start: _s, ...rest } = f;
    return rest;
  }

  async followup(req: MeetingFollowupRequest): Promise<MeetingFollowup> {
    const ai = this.ai();
    const tz = this.zone(req.timeZone);
    const m = req.id ? this.meeting(req.id) : undefined;
    const pid = req.progressId;
    this.step(pid, 'read', { count: req.notes.split(/\s+/).filter(Boolean).length });
    this.step(pid, 'ai');
    const { output: o, generatedBy } = await ai.run('meeting-followup', {
      title: req.title,
      when: this.when(req, tz),
      guests: req.guests.length > 0 ? req.guests.join(', ') : '(none listed)',
      today: ymd(wallAt(this.now(), tz)),
      notes: req.notes,
    });
    const clean = (s: string, max: number) => s.trim().slice(0, max);
    const result: MeetingFollowup = {
      id: req.id,
      title: req.title,
      summary: clean(o.summary, 1000),
      decisions: o.decisions
        .map((x) => clean(x, 300))
        .filter(Boolean)
        .slice(0, 12),
      actions: o.actions
        .map((a) => ({
          text: clean(a.text, 300),
          owner: clean(a.owner, 120) || null,
          due: /^\d{4}-\d{2}-\d{2}$/.test(a.due.trim()) ? a.due.trim() : null,
        }))
        .filter((a) => a.text !== '')
        .slice(0, 20),
      subject: clean(o.subject, 200),
      email: clean(o.email, 4000),
      notes: req.notes,
      madeAt: this.now(),
      generatedBy,
    };
    const kept: KeptFollowup = {
      ...result,
      key: notesKey({ seriesId: m?.seriesId ?? null, title: req.title }),
      start: req.start,
    };
    this.d.config.setState(
      FOLLOWUPS_KEY,
      [kept, ...this.keptFollowups().filter((f) => !(req.id && f.id === req.id))].slice(
        0,
        FOLLOWUPS_MAX,
      ),
    );
    this.step(pid, 'saved', { count: result.actions.length });
    this.step(pid, 'done');
    return result;
  }

  // ───────────────────────────── morning look-ahead ─────────────────────────────

  private wantsDayPush(): boolean {
    return (
      !!this.d.notifier &&
      this.d.enabled() &&
      this.d.config.getGlobalStored().notifications.events.includes('meetingDay')
    );
  }

  /** Once a minute: the first check after 07:00 sends the day's look-ahead, once per day. */
  async dayTick(): Promise<void> {
    if (this.pushing || !this.wantsDayPush()) return;
    const tz = this.zone();
    const t = this.now();
    const w = wallAt(t, tz);
    if (w.hour < DAY_PUSH_HOUR || w.hour > DAY_PUSH_LAST_HOUR) return;
    const day = ymd(w);
    if (this.d.config.getState<string>(DAY_PUSH_KEY) === day) return;
    this.d.config.setState(DAY_PUSH_KEY, day);
    this.pushing = true;
    try {
      const facts = this.dayFacts(t, tz);
      if (!facts) return;
      let text = { title: facts.title, body: facts.body };
      if (this.d.ai && (await this.d.ai.status()).engine !== 'none') {
        try {
          const { output } = await this.d.ai.run('meeting-day', { today: day, facts: facts.text });
          if (output.title.trim() && output.body.trim()) {
            text = {
              title: output.title.trim().slice(0, 80),
              body: output.body.trim().slice(0, 240),
            };
          }
        } catch (e) {
          this.d.log.warn(
            { err: (e as Error).message },
            'day look-ahead: AI failed, plain text sent',
          );
        }
      }
      this.d.notifier!.notifyCockpit({
        event: 'meetingDay',
        key: `meeting-day:${day}`,
        ttlMs: 12 * HOUR_MS,
        title: text.title,
        body: text.body,
        url: '/meetings',
        tag: `meeting-day-${day}`,
        repoId: null,
        subject: null,
      });
    } finally {
      this.pushing = false;
    }
  }

  /** Today's meetings still ahead, their clashes and the longest free block in working hours. Null = nothing today. */
  dayFacts(t: number, tz: string): { title: string; body: string; text: string } | null {
    const w = wallAt(t, tz);
    const dayStart = zonedEpoch(
      { year: w.year, month: w.month, day: w.day, hour: 0, minute: 0, second: 0 },
      tz,
    );
    const at = (h: number) => dayStart + h * HOUR_MS;
    const list = this.d.calendar
      .list()
      .meetings.filter((m) => m.end > t && m.start < dayStart + DAY_MS && m.end - m.start < DAY_MS)
      .sort((a, b) => a.start - b.start);
    if (list.length === 0) return null;
    const hm = (ms: number) =>
      new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(
        ms,
      );

    const clashes: string[] = [];
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!;
        const b = list[j]!;
        if (b.start >= a.end) break;
        clashes.push(`"${a.title}" and "${b.title}" overlap at ${hm(b.start)}`);
      }
    }
    // Longest gap inside working hours.
    let best = { from: 0, to: 0 };
    let cursor = Math.max(at(WORK_START), t);
    for (const m of [...list, { start: at(WORK_END), end: at(WORK_END) }]) {
      const s = Math.min(m.start, at(WORK_END));
      if (s - cursor > best.to - best.from) best = { from: cursor, to: s };
      cursor = Math.max(cursor, m.end);
    }
    const free = best.to - best.from >= FREE_MIN_MS ? best : null;
    const keys = list.filter((m) => m.priority === 'key');
    const minutes = list.reduce((n, m) => n + Math.round((m.end - m.start) / 60_000), 0);

    const text = [
      ...list.map(
        (m) =>
          `${hm(m.start)}–${hm(m.end)} ${m.title}${m.priority === 'key' ? ' (Key)' : ''}${m.guestCount > 0 ? `, ${m.guestCount} guests` : ''}`,
      ),
      `Total: ${list.length} meetings, ${minutes} minutes.`,
      clashes.length > 0 ? `Clashes: ${clashes.join('; ')}.` : 'No clashes.',
      free
        ? `Longest free block in working hours: ${hm(free.from)}–${hm(free.to)}.`
        : 'No free hour in working hours.',
    ].join('\n');

    const title =
      list.length === 1
        ? `1 meeting today, at ${hm(list[0]!.start)}`
        : `${list.length} meetings today, first at ${hm(list[0]!.start)}`;
    const body = [
      clashes[0] ? `Clash: ${clashes[0]}.` : null,
      keys[0] ? `Key: ${keys[0].title} at ${hm(keys[0].start)}.` : null,
      free ? `Free ${hm(free.from)}–${hm(free.to)} for focused work.` : null,
    ]
      .filter(Boolean)
      .join(' ');
    return { title, body: body || `${minutes} minutes in meetings.`, text };
  }
}
