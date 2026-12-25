import { motion } from 'motion/react';
import { CalendarOff, DoorOpen, Flag, Headset, LayoutList, RotateCw, Waves } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { effectivePhase, meetingLead } from '@relay/shared';
import { PageTitle } from '@/components/PageTitle';
import { TimeAgo } from '@/components/TimeAgo';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/api';
import {
  useCalendarFeeds,
  useCalendarStatus,
  useMeetings,
  useNow,
  useRefreshMeetings,
} from '@/lib/calendarApi';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { Horizon } from '@/meetings/Horizon';
import { ImportDialog } from '@/meetings/ImportDialog';
import { MeetingDialog } from '@/meetings/MeetingDialog';
import { MeetingList } from '@/meetings/MeetingList';
import { useMeetStore, type SchedulePrefill } from '@/meetings/meetStore';
import { NewMenu } from '@/meetings/NewMenu';
import { HolidayStrip } from '@/meetings/HolidayStrip';
import { JustEnded } from '@/meetings/JustEnded';
import { YourLinks } from '@/meetings/YourLinks';
import { NextUp } from '@/meetings/NextUp';
import {
  DAY_MS,
  dayStart,
  until,
  useMeetingsView,
  weekStart,
  type MeetingsView,
  type Row,
} from '@/meetings/meetingView';
import { PageLoader } from '@/components/loading';

/**
 * Meetings: everything on your calendar(s) that has not ended yet, over the range set in Settings (24 hours to a
 * month). The meeting that matters now on top, then the Horizon (a timeline where distance fades and Key meetings
 * keep a beam) or the List. Priority (Key / Normal / Quiet) comes from title rules or a hand-set mark, and always
 * says why.
 */

function rangeLabel(t: TFunction, days: number | undefined): string {
  if (!days || days === 1) return t('meetings.page.range.day');
  if (days === 7) return t('meetings.page.range.week');
  if (days === 31) return t('meetings.page.range.month');
  if (days % 7 === 0) return t('meetings.page.range.weeks', { count: days / 7 });
  return t('meetings.page.range.days', { count: days });
}

const VIEWS: { id: MeetingsView; label: 'horizon' | 'list'; icon: typeof Waves }[] = [
  { id: 'horizon', label: 'horizon', icon: Waves },
  { id: 'list', label: 'list', icon: LayoutList },
];

export function Meetings() {
  const { t } = useTranslation();
  const q = useMeetings();
  const status = useCalendarStatus();
  const feeds = useCalendarFeeds();
  const refresh = useRefreshMeetings();
  const [view, setView] = useMeetingsView();
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const [adding, setAdding] = useState(false);
  const [prefill, setPrefill] = useState<SchedulePrefill | null>(null);
  // "Schedule" asked elsewhere (the palette, a link just made): open the dialog here, filled in.
  const scheduleAsk = useMeetStore((s) => s.schedule);
  const scheduleOpened = useMeetStore((s) => s.scheduleOpened);
  useEffect(() => {
    if (!scheduleAsk) return;
    const { seq: _seq, ...p } = scheduleAsk;
    setPrefill(p);
    setAdding(true);
    scheduleOpened();
  }, [scheduleAsk, scheduleOpened]);
  const [importing, setImporting] = useState(false);
  const list = q.data;
  const skew = list ? list.now - q.dataUpdatedAt : 0;
  const now = useNow(1_000, skew);

  const rows = useMemo<Row[]>(
    () =>
      list
        ? list.meetings
            .map((m) => ({ ...m, phase: effectivePhase(m, now, meetingLead(m, list)) }))
            // A meeting you marked as ended stays (muted, with Undo) until its scheduled end.
            .filter((m) => m.phase !== 'over' || m.presence?.status === 'ended')
        : [],
    [list, now],
  );

  const summary = useMemo(() => {
    const weekEnd = weekStart(now) + 7 * DAY_MS;
    const thisWeek = rows.filter((m) => m.start < weekEnd);
    const keys = rows.filter((m) => m.priority === 'key').length;
    const next = rows.find((m) => m.phase !== 'live' && m.phase !== 'over');
    const today = rows.filter((m) => dayStart(m.start) === dayStart(now));
    const count = (s: string) => today.filter((m) => m.presence?.status === s).length;
    return {
      thisWeek: thisWeek.length,
      keys,
      next,
      today: {
        joined: count('joined'),
        here: count('here'),
        ended: count('ended'),
        toGo: today.filter((m) => !m.presence && m.phase !== 'over').length,
      },
    };
  }, [rows, now]);

  const googleOn = list?.connected ?? status.data?.connected ?? false;
  // Any source on (Google or a feed): the page has something to read.
  const connected = googleOn || (list?.sources.length ?? 0) > 0;
  const loading = q.isPending || status.isPending;
  const lookAheadDays = list?.lookAheadDays ?? 1;
  const range = rangeLabel(t, lookAheadDays);
  const failingFeeds = (feeds.data ?? []).filter((f) => f.enabled && f.lastError);
  const newMenu = (
    <NewMenu
      onSchedule={() => {
        setPrefill(null);
        setAdding(true);
      }}
      onImport={() => setImporting(true)}
    />
  );

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <PageTitle>{t('meetings.page.title')}</PageTitle>
          <p className="text-sm text-muted-foreground">
            {connected && rows.length > 0 ? (
              <>
                <span className="text-foreground">{summary.thisWeek}</span>{' '}
                {t('meetings.page.thisWeek')}
                {summary.keys ? (
                  <>
                    {' · '}
                    <span className="text-emphasis">
                      {t('meetings.page.key', { count: summary.keys })}
                    </span>
                  </>
                ) : null}
                {summary.next ? (
                  <> · {t('meetings.page.next', { in: until(summary.next.start - now) })}</>
                ) : null}
                {` · ${t('meetings.page.showing', { range })}`}
              </>
            ) : (
              t('meetings.page.lede', { range })
            )}
          </p>
          {connected ? <TodayTally t={summary.today} /> : null}
          {connected && list ? <HolidayStrip holidays={list.holidays} now={now} /> : null}
        </div>
        {connected ? (
          <div className="flex flex-wrap items-center gap-3">
            {newMenu}
            {status.data?.lastSyncAt ? (
              <span className="text-xs text-muted-foreground">
                {t('meetings.page.read')} <TimeAgo at={status.data.lastSyncAt} />
              </span>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              disabled={refresh.isPending}
              onClick={() => refresh.mutate()}
            >
              <RotateCw
                className={cn('size-4', refresh.isPending && 'motion-safe:animate-spin')}
                aria-hidden
              />
              {refresh.isPending ? t('meetings.page.reading') : t('meetings.page.readNow')}
            </Button>
            <div
              role="radiogroup"
              aria-label={t('meetings.page.view')}
              className="glass inline-flex rounded-full p-1"
            >
              {VIEWS.map((v) => {
                const on = view === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setView(v.id)}
                    className={cn(
                      'relative inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 type-micro transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      on ? 'text-primary-foreground' : 'text-foreground hover:bg-accent',
                    )}
                  >
                    {on ? (
                      <motion.span
                        layoutId="meetings-view"
                        className="absolute inset-0 rounded-full bg-primary"
                        transition={SPRING.settle}
                      />
                    ) : null}
                    <v.icon className="relative size-3.5" aria-hidden />
                    <span className="relative">{t(`meetings.page.${v.label}`)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>

      {q.error || refresh.error ? (
        <Alert variant="destructive">
          <AlertTitle>{t('meetings.page.loadFailed')}</AlertTitle>
          <AlertDescription>{describeError(q.error ?? refresh.error)}</AlertDescription>
        </Alert>
      ) : null}
      {status.data?.lastError ? (
        <Alert variant="destructive">
          <AlertTitle>{t('meetings.page.googleFailed')}</AlertTitle>
          <AlertDescription>{status.data.lastError}</AlertDescription>
        </Alert>
      ) : null}
      {failingFeeds.map((f) => (
        <Alert key={f.id} variant="destructive">
          <AlertTitle>{t('meetings.page.feedFailed', { name: f.label })}</AlertTitle>
          <AlertDescription>{f.lastError}</AlertDescription>
        </Alert>
      ))}

      <YourLinks />
      <JustEnded meetings={list?.ended ?? []} />

      {loading ? (
        <PageLoader skeleton="rows" />
      ) : !connected ? (
        <Empty
          title={t('meetings.page.noSourceTitle')}
          body={t('meetings.page.noSourceBody')}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              {newMenu}
              <Button asChild size="sm" variant="outline">
                <Link to="/settings#google">{t('meetings.page.connectGoogle')}</Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link to="/settings#calendar-feeds">{t('meetings.page.addFeed')}</Link>
              </Button>
            </div>
          }
        />
      ) : rows.length === 0 ? (
        <Empty
          title={t('meetings.page.clearTitle')}
          body={t('meetings.page.clearBody', { range })}
        />
      ) : (
        <div className="flex flex-col gap-8">
          <NextUp
            rows={rows}
            now={now}
            onPick={(id) => setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }))}
          />
          <motion.div
            key={view}
            initial={{ opacity: 0, y: 8, filter: 'blur(6px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            transition={SPRING.settle}
          >
            {view === 'horizon' ? (
              <Horizon
                rows={rows}
                now={now}
                lookAheadDays={lookAheadDays}
                focusId={focus?.id ?? null}
                focusSeq={focus?.n ?? 0}
              />
            ) : (
              <MeetingList
                rows={rows}
                now={now}
                lookAheadDays={lookAheadDays}
                focusId={focus?.id ?? null}
                focusSeq={focus?.n ?? 0}
              />
            )}
          </motion.div>
        </div>
      )}
      <MeetingDialog
        open={adding}
        onOpenChange={setAdding}
        targets={list?.targets ?? []}
        prefill={prefill}
      />
      <ImportDialog
        open={importing}
        onOpenChange={setImporting}
        targets={list?.targets ?? []}
        existing={list?.meetings ?? []}
      />
    </div>
  );
}

function Empty({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING.settle}
      className="flex flex-col items-center gap-3 rounded-surface border border-dashed border-hairline px-6 py-14 text-center"
    >
      <CalendarOff className="size-6 text-muted-foreground" aria-hidden />
      <div className="grid gap-1">
        <p className="font-medium">{title}</p>
        <p className="max-w-sm text-sm text-muted-foreground">{body}</p>
      </div>
      {action}
    </motion.div>
  );
}

/** Today at a glance: what you marked (in the call, in the room, ended) and what is still to come. */
function TodayTally({
  t: c,
}: {
  t: { joined: number; here: number; ended: number; toGo: number };
}) {
  const { t } = useTranslation();
  if (c.joined + c.here + c.ended + c.toGo === 0) return null;
  const items = [
    { n: c.joined, label: t('meetings.page.joined'), icon: Headset, tone: 'text-success' },
    { n: c.here, label: t('meetings.page.here'), icon: DoorOpen, tone: 'text-success' },
    { n: c.ended, label: t('meetings.page.ended'), icon: Flag, tone: 'text-muted-foreground' },
  ].filter((i) => i.n > 0);
  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span className="type-micro text-foreground">{t('meetings.page.today')}</span>
      {items.map((i) => (
        <motion.span
          key={i.label}
          layout
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={SPRING.settle}
          className={cn('inline-flex items-center gap-1', i.tone)}
        >
          <i.icon className="size-3.5" aria-hidden />
          <span className="font-mono tabular-nums">{i.n}</span> {i.label}
        </motion.span>
      ))}
      <span className="inline-flex items-center gap-1">
        <span className="font-mono tabular-nums text-foreground">{c.toGo}</span>{' '}
        {t('meetings.page.toGo')}
      </span>
    </p>
  );
}
