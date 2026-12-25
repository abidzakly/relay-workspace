import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { Trans, useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, MessageSquareWarning, ScanSearch } from 'lucide-react';
import type { InboxMr } from '@relay/shared';
import { Badge } from '@/components/Badge';
import { useUserLabel } from '@/components/MrBits';
import { Avatar } from '@/components/mr/Avatar';
import { SPRING } from '@/lib/motion/presets';
import { stackWaitLabel } from '@/lib/mrStacks';
import { reviewLink } from '@/lib/reviewApi';
import { useNow } from '@/lib/useNow';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';
import { shortAge } from './age';
import type { Verdict } from './approval';
import { ApprovalCell } from './ApprovalVerdict';
import type { Journey } from './journey';
import { JourneyTrack, useStopText } from './JourneyTrack';
import { InboxPeek } from './InboxPeek';
import { CardSkin } from './CardSkin';
import { cardSkin } from './skin';
import { Mark } from './InboxPulse';
import './inbox.css';

/** The story table's columns: № · story · stage · approval · actions. Shared by the header and every row. */
export const INBOX_COLS =
  'md:grid md:grid-cols-[2.75rem_minmax(0,1fr)_8.5rem_6rem_4.5rem] md:items-center md:gap-x-5';

export const mrKey = (m: Pick<InboxMr, 'repoId' | 'iid'>) => `${m.repoId}#${m.iid}`;

/** The column names, once above the list (wide screens only). */
export function InboxColumns() {
  const { t } = useTranslation();
  return (
    <div
      aria-hidden
      className={cn(
        'type-micro hidden border-b-[3px] border-foreground pr-[calc(0.25rem+1px)] pb-1 pl-[calc(0.75rem+1px)] text-foreground md:grid',
        INBOX_COLS,
      )}
    >
      <span>№</span>
      <span>{t('mrInbox.cols.mr')}</span>
      <span>{t('mrInbox.cols.stage')}</span>
      <span>{t('mrInbox.cols.approval')}</span>
      <span />
    </div>
  );
}

/** Who must act next: me, one person (face + name), several reviewers, or nobody (finished). */
export function turnOf(m: InboxMr): { kind: 'you' | 'people' | 'none'; people: string[] } {
  if (m.state === 'merged' || m.state === 'closed') return { kind: 'none', people: [] };
  if (m.action.yours || m.timing.waitingOn.kind === 'you') return { kind: 'you', people: [] };
  if (m.timing.waitingOn.kind === 'reviewer') {
    const pending = m.reviewers.filter((r) => !r.approved).map((r) => r.username);
    const people = pending.length ? pending : m.reviewers.map((r) => r.username);
    return people.length ? { kind: 'people', people } : { kind: 'none', people: [] };
  }
  return m.author ? { kind: 'people', people: [m.author] } : { kind: 'none', people: [] };
}

const ACCENT = <span key="a" className="type-accent text-[1.08em] font-normal" />;

/**
 * The row's one sentence, in the cover's voice: whose move it is ("On @jane.doe for 1d", "Your move: looks ready to
 * merge"), what holds it up, and open threads. Serif accent on the word that matters.
 */
function Sentence({ m, journey }: { m: InboxMr; journey: Journey }) {
  const { t } = useTranslation();
  const label = useUserLabel();
  const why = useStopText();
  const now = useNow();
  const turn = turnOf(m);
  const since = m.timing.waitingOn.since;
  const age = since && turn.kind !== 'none' ? shortAge(now - since) : null;
  const threads = m.unresolvedCount ?? 0;
  const blocker =
    journey.stops.find((st) => st.state === 'blocked' && st.why.key !== 'threadsOpen') ?? null;
  const wait = stackWaitLabel(m);
  const restack = m.stack?.parentMoved === true;
  const action = t(
    restack
      ? 'mrInbox.action.restackNeeded'
      : m.action.waitingParent
        ? 'mrInbox.action.waitingParent'
        : `mrInbox.action.${m.action.kind}`,
  );
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
      {turn.kind === 'you' && (
        <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
          <Mark className="bg-warning" />
          <Trans i18nKey="mrInbox.sentence.yours" values={{ action }} components={[ACCENT]} />
        </span>
      )}
      {turn.kind === 'people' && (
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <span className="flex -space-x-1.5">
            {turn.people.slice(0, 3).map((p) => (
              <Avatar key={p} name={p} size="sm" className="size-5 ring-2 ring-background" />
            ))}
          </span>
          <span className="truncate text-foreground">
            <Trans
              i18nKey={turn.people.length > 1 ? 'mrInbox.sentence.onMany' : 'mrInbox.sentence.on'}
              values={{ name: label(turn.people[0]!), count: turn.people.length - 1 }}
              components={[ACCENT]}
            />
          </span>
          {age && <span className="font-mono text-2xs">{t('mrInbox.sentence.for', { age })}</span>}
        </span>
      )}
      {turn.kind === 'none' && (
        <span>
          {m.timing.finishedAfter
            ? t(`mrInbox.row.finished_${m.timing.finishedAfter.kind}`, {
                age: `${m.timing.finishedAfter.approx ? '~' : ''}${m.timing.finishedAfter.label}`,
              })
            : t(`mrInbox.action.${m.action.kind}`)}
        </span>
      )}
      {blocker && (
        <span className="inline-flex items-center gap-1.5 text-destructive">
          <Mark className="bg-destructive" />
          {wait && blocker.why.key === 'waitingParent' ? wait : why(blocker)}
        </span>
      )}
      {threads > 0 && (
        <span className="inline-flex items-center gap-1 text-warning">
          <MessageSquareWarning aria-hidden className="size-3.5" />
          {t('mrInbox.row.unresolved', { count: threads })}
        </span>
      )}
      {m.card?.conflict && (
        <span className="text-destructive">{t('mrInbox.row.linkConflict')}</span>
      )}
    </p>
  );
}

/** Five ink nodes and the name of the stage the MR stands at; the full track is in the peek. */
function StageCell({ journey }: { journey: Journey }) {
  const { t } = useTranslation();
  const why = useStopText();
  const here = journey.stops[Math.min(journey.focus, journey.stops.length - 1)]!;
  const over = journey.focus >= journey.stops.length;
  const blocked = journey.stops.some((s) => s.state === 'blocked');
  const summary = over
    ? t('mrInbox.journey.why.merged')
    : `${t(`mrInbox.journey.stage.${here.stage}`)}: ${why(here)}`;
  return (
    <span className="grid gap-1.5" title={summary}>
      <span aria-hidden className="flex items-center">
        {journey.stops.map((s, i) => (
          <span key={s.stage} className="flex items-center">
            {i > 0 && (
              <span
                className={cn('h-px w-3.5', i <= journey.focus ? 'bg-foreground' : 'bg-border')}
              />
            )}
            <span
              className={cn(
                'size-2.5 rounded-full border',
                s.state === 'done' && 'border-foreground bg-foreground',
                s.state === 'active' &&
                  'border-foreground bg-background ring-[3px] ring-foreground/10',
                s.state === 'blocked' && 'border-destructive bg-destructive',
                s.state === 'todo' && 'border-border bg-background',
                s.state === 'skipped' && 'border-dashed border-foreground/35 bg-background',
              )}
            />
          </span>
        ))}
      </span>
      <span
        className={cn(
          'type-micro truncate',
          blocked ? 'text-destructive' : over ? 'text-plum-ink' : 'text-foreground',
        )}
      >
        {over ? t('mrInbox.journey.why.merged') : t(`mrInbox.journey.stage.${here.stage}`)}
      </span>
      <span className="sr-only">{summary}</span>
    </span>
  );
}

export interface RowProps {
  m: InboxMr;
  v: Verdict;
  journey: Journey;
  search: string;
  /** Position in the list (1-based), printed as the row's number. */
  n: number;
  focused: boolean;
  peek: boolean;
  /** Another stage is picked on the relay track: this row steps back. */
  dimmed: boolean;
  onPeek: () => void;
  onFocus: () => void;
  inStack?: boolean;
}

const ACTION =
  'inline-grid size-8 place-items-center rounded-control text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&_svg]:size-4';

/**
 * One MR as a story on the page: its number, where it lives, the headline, and one sentence about whose move it is and
 * what holds it up. To the right, the same two columns on every row: the stage on the road to merge and the approval
 * ring. Clicking the row opens the drawer; Review and Peek sit at the end.
 */
export function InboxRow({
  m,
  v,
  journey,
  search,
  n,
  focused,
  peek,
  dimmed,
  onPeek,
  onFocus,
  inStack,
}: RowProps) {
  const { t } = useTranslation();
  const userLabel = useUserLabel();
  const reduced = useReducedMotion();
  const ref = useRef<HTMLLIElement>(null);
  const open = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [focused]);
  const age = m.timing.phase === 'open' ? m.timing.openFor : null;
  const skin = cardSkin(m, v, journey);
  return (
    <motion.li
      ref={ref}
      layout={reduced ? false : 'position'}
      initial={reduced ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: dimmed ? 0.35 : 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={SPRING.settle}
      data-mr={mrKey(m)}
      data-focused={focused ? '' : undefined}
      onFocus={onFocus}
      className={cn(
        'group relative overflow-hidden rounded-surface border border-hairline shadow-rest transition-[border-color,box-shadow,background-color] duration-200 hover:border-border hover:shadow-lift data-[focused]:border-foreground',
        'bg-card',
        skin.draft && 'border-dashed',
      )}
    >
      <CardSkin skin={skin} seed={mrKey(m)} />
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 w-[3px] origin-top scale-y-0 bg-foreground transition-transform duration-300 group-hover:scale-y-100 group-data-[focused]:scale-y-100"
      />
      {/* A click anywhere on the row that is not on a control opens the drawer, like the headline link. */}
      <div
        className={cn(
          'relative grid cursor-pointer grid-cols-[2.25rem_minmax(0,1fr)] gap-x-3 gap-y-2 py-4 pr-1 pl-3',
          INBOX_COLS,
        )}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('a, button') || window.getSelection()?.toString())
            return;
          open.current?.click();
        }}
      >
        <span
          className={cn(
            'self-start font-mono text-2xl leading-none tabular-nums transition-colors',
            m.action.yours
              ? 'text-foreground'
              : 'text-muted-foreground/60 group-hover:text-foreground',
          )}
        >
          {inStack && m.stack ? `#${m.stack.position}` : String(n).padStart(2, '0')}
        </span>

        <div className="grid min-w-0 gap-1">
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-2xs text-muted-foreground uppercase">
            <span className="truncate text-foreground">
              {m.repoName} !{m.iid}
            </span>
            {m.author && (
              <span
                className="normal-case"
                title={t('mrInbox.row.authorTitle', { name: m.author })}
              >
                {userLabel(m.author)}
              </span>
            )}
            {age && (
              <span
                className={cn(
                  'tabular-nums',
                  age.level === 'red' && 'font-semibold text-destructive',
                  age.level === 'amber' && 'font-semibold text-warning',
                )}
                title={t('mrInbox.card.ageTitle', { age: age.label })}
              >
                {age.label}
              </span>
            )}
            {m.draft && <Badge variant="secondary">{t('mrInbox.card.draft')}</Badge>}
            {m.isVersionMr && <Badge variant="outline">{t('mrInbox.row.versionMr')}</Badge>}
            {m.unreadNotes > 0 && (
              <span className="rounded-full bg-foreground px-1.5 py-px font-sans text-2xs font-semibold text-background normal-case">
                {t('mrInbox.row.unread', { count: m.unreadNotes })}
              </span>
            )}
          </p>
          <Link
            ref={open}
            to={{ pathname: `/mrs/${m.repoId}/${m.iid}`, search }}
            data-open
            title={m.title}
            className="line-clamp-2 min-w-0 text-lg leading-snug font-semibold tracking-[-0.02em] break-all decoration-1 underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-none md:line-clamp-1"
          >
            {m.title}
          </Link>
          <Sentence m={m} journey={journey} />
        </div>

        <div className="col-start-2 flex flex-wrap items-center gap-x-5 gap-y-2 md:contents">
          <StageCell journey={journey} />
          <ApprovalCell m={m} v={v} size={22} />
          <span className="ml-auto flex items-center justify-end gap-0.5 md:ml-0 md:opacity-0 md:transition-opacity md:group-focus-within:opacity-100 md:group-hover:opacity-100 md:group-data-[focused]:opacity-100 [@media(pointer:coarse)]:opacity-100">
            <Link
              {...reviewLink(m.repoId, m.iid, `/mrs${search}`, 'MR Inbox')}
              data-review
              aria-label={t('mrInbox.row.reviewAria', { iid: m.iid })}
              title={t('mrInbox.row.reviewTitle')}
              className={ACTION}
            >
              <ScanSearch aria-hidden />
            </Link>
            <button
              type="button"
              aria-expanded={peek}
              aria-label={
                peek ? t('mrInbox.card.peekClose') : t('mrInbox.card.peekAria', { iid: m.iid })
              }
              title={t('mrInbox.card.peek')}
              onClick={onPeek}
              className={cn(ACTION, peek && 'bg-accent text-foreground')}
            >
              <ChevronDown
                aria-hidden
                className={cn('transition-transform duration-200', peek && 'rotate-180')}
              />
            </button>
          </span>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {peek && (
          <motion.div
            key="peek"
            initial={reduced ? false : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
            transition={SPRING.settle}
            className="relative overflow-hidden"
          >
            <div className="mx-3 mb-3 grid gap-5 rounded-control border border-hairline bg-muted/40 p-4 md:ml-[4.25rem]">
              <JourneyTrack journey={journey} />
              <InboxPeek m={m} search={search} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.li>
  );
}
