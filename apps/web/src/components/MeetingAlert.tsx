import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { SourceChip } from '@/meetings/parts';
import { BriefDialog, useAiOn } from '@/meetings/BriefDialog';
import { useTranslation } from 'react-i18next';
import {
  CalendarClock,
  ChevronDown,
  DoorOpen,
  Flag,
  MapPin,
  NotebookText,
  Video,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import {
  meetingLead,
  meetingPhase,
  type Meeting,
  type MeetingPhase,
  type MeetingPresence,
} from '@relay/shared';
import { useDismissMeeting, useMeetings, useNow, useSetMeetingPresence } from '@/lib/calendarApi';
import { useFeatures } from '@/lib/features';
import { vibrate } from '@/lib/haptics';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { ISLAND_LAYOUT_ID, useIslandPlacement, useIslandStore } from '@/components/toast/island';
import { IslandFrame } from '@/components/toast/IslandFrame';
import { BodyPortal } from '@/components/toast/BodyPortal';
import { useCoarsePointer, useReducedMotion } from '@/workspace/useMedia';

/**
 * The floating meeting alert: a small glass island at the top of every page while a meeting is under way (or about to
 * start) and you have neither marked it (joined, in the room, ended) nor dismissed it. It does not time out on its
 * own: a missed meeting stays in view until it ends. Hover (or tap) opens it into a card: Join for a call, "I'm here"
 * for a room, "Ended" when it is over already, and Dismiss.
 */

type Shown = Meeting & { phase: Extract<MeetingPhase, 'soon' | 'live'> };

const pad = (n: number) => String(n).padStart(2, '0');

/** `4:07`, or `1:04:07` past an hour. */
function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

function ago(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return 'just started';
  if (min < 60) return `started ${min} min ago`;
  return `started ${Math.floor(min / 60)} h ${min % 60} min ago`;
}

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const range = (m: Meeting) => `${timeFmt.format(m.start)} – ${timeFmt.format(m.end)}`;

const RESPONSE_NOTE: Partial<Record<Meeting['response'], string>> = {
  tentative: 'You said maybe',
  needsAction: 'Not answered yet',
};

export function MeetingAlert() {
  const on = useFeatures().calendar;
  // The Meetings page lists the same meetings, with the same actions.
  const onPage = useLocation().pathname.startsWith('/meetings');
  if (!on || onPage) return null;
  return <MeetingAlertInner />;
}

function MeetingAlertInner() {
  const q = useMeetings();
  const dismiss = useDismissMeeting();
  const presence = useSetMeetingPresence();
  const reduced = useReducedMotion();
  const coarse = useCoarsePointer();
  const list = q.data;
  const skew = list ? list.now - q.dataUpdatedAt : 0;

  // A fast clock only while something is near; otherwise a slow one to notice the next "soon".
  const [fast, setFast] = useState(false);
  const now = useNow(fast ? 1000 : 15_000, skew);

  const shown = useMemo<Shown[]>(() => {
    if (!list?.connected) return [];
    const out: Shown[] = [];
    for (const m of list.meetings) {
      if (m.dismissed || m.presence) continue;
      const phase = meetingPhase(m, now, meetingLead(m, list));
      if (phase === 'soon' || phase === 'live') out.push({ ...m, phase });
    }
    // Under way first (the longest-running is the most missed), then the next to start.
    return out.sort((a, b) =>
      a.phase === b.phase ? a.start - b.start : a.phase === 'live' ? -1 : 1,
    );
  }, [list, now]);

  useEffect(() => {
    const near =
      list?.meetings.some(
        (m) =>
          !m.dismissed &&
          !m.presence &&
          m.end > now &&
          m.start - now < meetingLead(m, list) * 1000 + 20_000,
      ) ?? false;
    setFast(near);
  }, [list, now]);

  // One soft buzz when a meeting goes live in front of you.
  const liveKey = shown
    .filter((m) => m.phase === 'live')
    .map((m) => m.id)
    .join('\n');
  const seenLive = useRef(new Set<string>());
  useEffect(() => {
    for (const id of liveKey ? liveKey.split('\n') : []) {
      if (seenLive.current.has(id)) continue;
      seenLive.current.add(id);
      vibrate('pop');
    }
  }, [liveKey]);

  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const closeTimer = useRef<number | undefined>(undefined);
  const expanded = open || pinned;
  const lead = shown[0];
  // In the Island toast layout a toast borrows this island for a moment; the meeting steps aside, then morphs back.
  const lent = useIslandStore((s) => s.toast);
  // Where the island sits (its grip moves it); it enters and leaves through that edge.
  const place = useIslandPlacement();
  const out = place.row === 'top' ? -1 : 1;
  const setOnIsland = useIslandStore((s) => s.setMeeting);
  useEffect(() => {
    setOnIsland(!!lead);
    return () => setOnIsland(false);
  }, [lead, setOnIsland]);

  useEffect(() => {
    if (!lead) {
      setOpen(false);
      setPinned(false);
    }
  }, [lead]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setPinned(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  const hoverIn = () => {
    if (coarse) return;
    window.clearTimeout(closeTimer.current);
    setOpen(true);
  };
  const hoverOut = () => {
    if (coarse) return;
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setOpen(false), 260);
  };

  const join = (m: Meeting) => {
    const url = m.joinUrl ?? m.htmlLink;
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
    // Opening a call link means you are in it; an event page alone just hides the alert.
    if (m.joinUrl) presence.mutate({ id: m.id, status: 'joined' });
    else dismiss.mutate({ id: m.id });
  };

  return (
    <BodyPortal>
      <div className={place.className} style={place.style} aria-live="polite">
        <IslandFrame placement={place} active={!!lead && !lent}>
          <AnimatePresence>
            {lead && !lent ? (
              <motion.section
                key="meeting-island"
                layoutId={ISLAND_LAYOUT_ID}
                layout
                aria-label="Meeting alert"
                // No `filter` here: on the element that blurs its backdrop, Safari would drop the blur.
                initial={{ opacity: 0, y: 28 * out, scale: 0.86 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 20 * out, scale: 0.92 }}
                transition={SPRING.settle}
                style={{ borderRadius: expanded ? 22 : 999, transformOrigin: place.origin }}
                onPointerEnter={hoverIn}
                onPointerLeave={hoverOut}
                className={cn(
                  'glass',
                  'pointer-events-auto relative isolate overflow-hidden text-foreground',
                  expanded
                    ? 'w-[min(24rem,calc(100vw-1.5rem))]'
                    : 'max-w-[min(26rem,calc(100vw-1.5rem))]',
                )}
              >
                <Glow live={lead.phase === 'live'} reduced={reduced} />
                <LayoutGroup>
                  <AnimatePresence mode="popLayout" initial={false}>
                    {expanded ? (
                      <Card
                        key="card"
                        meetings={shown}
                        now={now}
                        onJoin={join}
                        onMark={(m, status) => presence.mutate({ id: m.id, status })}
                        onDismiss={(m) => dismiss.mutate({ id: m.id })}
                        onCollapse={() => {
                          setOpen(false);
                          setPinned(false);
                        }}
                      />
                    ) : (
                      <Pill
                        key="pill"
                        lead={lead}
                        more={shown.length - 1}
                        now={now}
                        reduced={reduced}
                        onOpen={() => setPinned(true)}
                      />
                    )}
                  </AnimatePresence>
                </LayoutGroup>
              </motion.section>
            ) : null}
          </AnimatePresence>
        </IslandFrame>
      </div>
    </BodyPortal>
  );
}

/** A slow breathing wash of the emphasis ink behind a live meeting; a quiet one before it starts. */
function Glow({ live, reduced }: { live: boolean; reduced: boolean }) {
  return (
    <motion.span
      aria-hidden
      className="pointer-events-none absolute inset-0 -z-10"
      style={{
        background: live
          ? 'radial-gradient(120% 140% at 0% 50%, color-mix(in oklch, var(--emphasis) 22%, transparent), transparent 70%)'
          : 'radial-gradient(120% 140% at 0% 50%, color-mix(in oklch, var(--emphasis) 9%, transparent), transparent 70%)',
      }}
      animate={live && !reduced ? { opacity: [0.55, 1, 0.55] } : { opacity: 0.8 }}
      transition={
        live && !reduced ? { duration: 2.8, ease: 'easeInOut', repeat: Infinity } : SPRING.settle
      }
    />
  );
}

function LiveDot({ live, reduced }: { live: boolean; reduced: boolean }) {
  return (
    <span className="relative flex size-2.5 shrink-0 items-center justify-center" aria-hidden>
      {live && !reduced ? (
        <motion.span
          className="absolute inset-0 rounded-full bg-emphasis"
          initial={{ scale: 1, opacity: 0.55 }}
          animate={{ scale: 2.6, opacity: 0 }}
          transition={{ duration: 1.6, ease: 'easeOut', repeat: Infinity }}
        />
      ) : null}
      <span
        className={cn(
          'relative size-2 rounded-full',
          live ? 'bg-emphasis' : 'border border-emphasis/70 bg-transparent',
        )}
      />
    </span>
  );
}

const fade = {
  initial: { opacity: 0, filter: 'blur(4px)' },
  animate: { opacity: 1, filter: 'blur(0px)' },
  exit: { opacity: 0, filter: 'blur(4px)' },
  transition: SPRING.settle,
};

function Pill({
  lead,
  more,
  now,
  reduced,
  onOpen,
}: {
  lead: Shown;
  more: number;
  now: number;
  reduced: boolean;
  onOpen: () => void;
}) {
  const live = lead.phase === 'live';
  return (
    <motion.button
      type="button"
      layout="position"
      {...fade}
      onClick={onOpen}
      aria-expanded={false}
      whileTap={{ scale: 0.97, transition: SPRING.press }}
      className="flex w-full min-w-0 cursor-pointer items-center gap-2.5 py-2 pr-2.5 pl-3.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <LiveDot live={live} reduced={reduced} />
      <span className="type-micro shrink-0 text-emphasis">{live ? 'Live' : 'Soon'}</span>
      {lead.priority === 'key' ? (
        <span className="shrink-0 text-xs text-emphasis" title="Key meeting" aria-label="Key">
          ◆
        </span>
      ) : null}
      {lead.mode === 'onsite' ? (
        <MapPin
          className="size-3.5 shrink-0 text-muted-foreground"
          aria-label={lead.place ? `Onsite: ${lead.place}` : 'Onsite'}
        />
      ) : null}
      <motion.span layoutId="meeting-title" className="min-w-0 truncate text-sm font-medium">
        {lead.title}
      </motion.span>
      <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
        {live ? clock(now - lead.start) : `in ${clock(lead.start - now)}`}
      </span>
      {more > 0 ? (
        <span className="shrink-0 rounded-full bg-foreground/8 px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
          +{more}
        </span>
      ) : null}
      <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
    </motion.button>
  );
}

function Card({
  meetings,
  now,
  onJoin,
  onMark,
  onDismiss,
  onCollapse,
}: {
  meetings: Shown[];
  now: number;
  onJoin: (m: Meeting) => void;
  onMark: (m: Meeting, status: MeetingPresence) => void;
  onDismiss: (m: Meeting) => void;
  onCollapse: () => void;
}) {
  return (
    <motion.div layout="position" {...fade} className="grid gap-1 p-2">
      <div className="flex items-center justify-between px-2 pt-1">
        <span className="type-micro text-muted-foreground">
          {meetings.length === 1 ? 'Meeting' : `${meetings.length} meetings`}
        </span>
        <button
          type="button"
          onClick={onCollapse}
          aria-label="Collapse"
          className="-mr-1 grid size-7 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/6 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ChevronDown className="size-4 rotate-180" aria-hidden />
        </button>
      </div>
      <AnimatePresence initial={false}>
        {meetings.map((m, i) => (
          <motion.article
            key={m.id}
            layout
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0, transition: { ...SPRING.settle, delay: i * 0.04 } }}
            exit={{ opacity: 0, x: 24, transition: SPRING.settle }}
            className={cn('grid gap-3 rounded-[16px] p-3', i > 0 && 'border-t border-hairline')}
          >
            <div className="grid gap-1">
              <span
                className={cn(
                  'type-micro',
                  m.phase === 'live' ? 'text-emphasis' : 'text-muted-foreground',
                )}
              >
                {m.phase === 'live'
                  ? `Live · ${ago(now - m.start)}`
                  : `Starts in ${clock(m.start - now)}`}
              </span>
              {i === 0 ? (
                <motion.h2
                  layoutId="meeting-title"
                  className="text-base leading-snug font-semibold tracking-[-0.01em]"
                >
                  {m.title}
                </motion.h2>
              ) : (
                <h2 className="text-base leading-snug font-semibold tracking-[-0.01em]">
                  {m.title}
                </h2>
              )}
              <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                  <CalendarClock className="size-3.5" aria-hidden />
                  {range(m)}
                </span>
                <SourceChip m={m} />
                {RESPONSE_NOTE[m.response] ? <span>{RESPONSE_NOTE[m.response]}</span> : null}
              </p>
              <Where m={m} />
              {m.phase === 'live' ? <Progress start={m.start} end={m.end} now={now} /> : null}
            </div>
            <Actions m={m} onJoin={onJoin} onMark={onMark} onDismiss={onDismiss} />
          </motion.article>
        ))}
      </AnimatePresence>
    </motion.div>
  );
}

/** How far into the meeting you are: a hairline that fills. */
function Progress({ start, end, now }: { start: number; end: number; now: number }) {
  const p = Math.min(1, Math.max(0, (now - start) / (end - start)));
  return (
    <div className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-foreground/8" aria-hidden>
      <motion.div
        className="h-full origin-left rounded-full bg-emphasis"
        initial={false}
        animate={{ scaleX: p }}
        transition={SPRING.settle}
      />
    </div>
  );
}

/** Online or onsite, in one line: the call service, or the room (so you know whether to click or to walk). */
function Where({ m }: { m: Meeting }) {
  if (m.mode === 'unknown') return null;
  const online = m.mode !== 'onsite';
  return (
    <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs">
      {online ? (
        <span className="inline-flex shrink-0 items-center gap-1 text-emphasis">
          <Video className="size-3.5" aria-hidden />
          {m.mode === 'hybrid' ? 'Hybrid' : 'Online'}
        </span>
      ) : null}
      {m.place ? (
        <span className="inline-flex min-w-0 items-center gap-1 text-foreground">
          <MapPin className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{m.place}</span>
        </span>
      ) : null}
    </p>
  );
}

const pillBtn =
  'inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full text-xs font-semibold tracking-[0.04em] uppercase transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50';

/**
 * The card's actions, shaped by where the meeting is: a call leads with Join, a room with "I'm here", hybrid offers
 * both. "Ended" says it is over already; Dismiss only hides the alert.
 */
function Actions({
  m,
  onJoin,
  onMark,
  onDismiss,
}: {
  m: Meeting;
  onJoin: (m: Meeting) => void;
  onMark: (m: Meeting, status: MeetingPresence) => void;
  onDismiss: (m: Meeting) => void;
}) {
  const { t } = useTranslation();
  const aiOn = useAiOn();
  const [briefOpen, setBriefOpen] = useState(false);
  const onsiteFirst = m.mode === 'onsite' || (!m.joinUrl && m.mode !== 'online');
  const primary = onsiteFirst ? (
    <motion.button
      type="button"
      whileTap={{ scale: 0.96, transition: SPRING.press }}
      onClick={() => onMark(m, 'here')}
      className={cn(pillBtn, 'flex-1 bg-primary px-4 text-primary-foreground hover:bg-primary/85')}
    >
      <DoorOpen className="size-4" aria-hidden />
      I’m here
    </motion.button>
  ) : (
    <motion.button
      type="button"
      whileTap={{ scale: 0.96, transition: SPRING.press }}
      onClick={() => onJoin(m)}
      disabled={!m.joinUrl && !m.htmlLink}
      className={cn(pillBtn, 'flex-1 bg-primary px-4 text-primary-foreground hover:bg-primary/85')}
    >
      <Video className="size-4" aria-hidden />
      {m.joinUrl ? 'Join' : 'Open event'}
    </motion.button>
  );
  const ghost = 'px-3 text-muted-foreground hover:bg-foreground/6 hover:text-foreground';
  return (
    <div className="flex items-center gap-1.5">
      {primary}
      {aiOn ? (
        <motion.button
          type="button"
          whileTap={{ scale: 0.96, transition: SPRING.press }}
          onClick={() => setBriefOpen(true)}
          title={t('meetings.brief.open', { name: m.title })}
          className={cn(pillBtn, ghost)}
        >
          <NotebookText className="size-3.5" aria-hidden />
          {t('meetings.brief.button')}
        </motion.button>
      ) : null}
      <BriefDialog m={m} open={briefOpen} onOpenChange={setBriefOpen} />
      {m.mode === 'hybrid' ? (
        <motion.button
          type="button"
          whileTap={{ scale: 0.96, transition: SPRING.press }}
          onClick={() => onMark(m, 'here')}
          title="I’m in the room"
          className={cn(pillBtn, ghost)}
        >
          <DoorOpen className="size-3.5" aria-hidden />
          Here
        </motion.button>
      ) : null}
      <motion.button
        type="button"
        whileTap={{ scale: 0.96, transition: SPRING.press }}
        onClick={() => onMark(m, 'ended')}
        title="The meeting is over already"
        className={cn(pillBtn, ghost)}
      >
        <Flag className="size-3.5" aria-hidden />
        Ended
      </motion.button>
      <motion.button
        type="button"
        whileTap={{ scale: 0.96, transition: SPRING.press }}
        onClick={() => onDismiss(m)}
        aria-label="Dismiss the alert"
        title="Dismiss the alert"
        className={cn(
          pillBtn,
          'w-9 text-muted-foreground hover:bg-foreground/6 hover:text-foreground',
        )}
      >
        <X className="size-3.5" aria-hidden />
      </motion.button>
    </div>
  );
}
