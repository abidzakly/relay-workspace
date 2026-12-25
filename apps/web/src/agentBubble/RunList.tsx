import { ChevronDown, MessageCircleQuestion, Wand2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { diagnosisOfState, verifyOfState, type Workspace } from '@relay/shared';
import { Helper, helperState } from '@/cockpit/Helper';
import { sessionLabel } from '@/cockpit/SessionDock';
import { TaskCount } from '@/cockpit/TaskCount';
import { WS_DOT } from '@/cockpit/wsColors';
import type { SessionView } from '@/lib/sessionApi';
import { cn } from '@/lib/utils';
import { useBubbleStore } from './bubbleStore';
import { isStoppable, RUN_GROUPS, type RunGroup, type RunItem } from './runItems';
import { useRunMenu } from './runMenu';

/** The bubble's list: one foldable section per group, each row with a pick box (when it can be stopped). */
export function RunList({
  items,
  sessions,
  workspaces,
  repoName,
  onOpen,
  onOpenInCockpit,
  onOpenBuilds,
}: {
  items: readonly RunItem[];
  sessions: readonly SessionView[];
  workspaces: readonly Workspace[];
  repoName: (id: string) => string;
  onOpen: (it: RunItem) => void;
  onOpenInCockpit: (s: SessionView) => void;
  onOpenBuilds: () => void;
}) {
  const { t } = useTranslation();
  const folded = useBubbleStore((s) => s.folded);
  const toggleFold = useBubbleStore((s) => s.toggleFold);
  const picked = useBubbleStore((s) => s.picked);
  const togglePick = useBubbleStore((s) => s.togglePick);

  const labelOf = (it: RunItem): string =>
    'session' in it
      ? sessionLabel(it.session, sessions, t)
      : t('agentBubble.build.title', { repo: repoName(it.build.job.repoId) });

  // A right-click on a row opens its menu (Open, Stop, Force stop, and the session's or build's own items).
  const runMenu = useRunMenu({ labelOf, onOpen, onOpenInCockpit, onOpenBuilds });

  /** A build row's second line. A session row's is `SessionSub`. */
  const buildSubOf = (it: Exclude<RunItem, { session: SessionView }>): string => {
    const b = it.build;
    if (it.kind === 'buildChat') {
      // The diagnosis headline is AI output: shown as written.
      return diagnosisOfState(b.job.state)?.headline ?? t('agentBubble.build.chat');
    }
    if (b.cancelling) return t('agentBubble.build.cancelling');
    const what = verifyOfState(b.job.state)
      ? t('agentBubble.build.verify')
      : t('agentBubble.build.retry');
    const when =
      b.job.status === 'queued' ? t('agentBubble.build.queued') : t('agentBubble.build.running');
    return `${what} · ${when}`;
  };

  return (
    <div className="grid gap-1">
      {RUN_GROUPS.map((g) => {
        const rows = items.filter((it) => it.group === g);
        if (rows.length === 0) return null;
        const closed = folded.includes(g);
        const name = t(`agentBubble.groups.${g}`);
        return (
          <section key={g} aria-label={name} className="grid gap-0.5">
            <GroupHeader
              group={g}
              name={name}
              count={rows.length}
              closed={closed}
              onToggle={() => toggleFold(g)}
            />
            {!closed && (
              <ul className="grid gap-0.5">
                {rows.map((it) => {
                  const label = labelOf(it);
                  const on = picked.includes(it.key);
                  return (
                    <li
                      key={it.key}
                      onContextMenu={(e) => runMenu.onContextMenu(e, it)}
                      className={cn(
                        'flex items-center gap-2 rounded-control px-2 py-1.5',
                        on ? 'bg-primary/10' : 'hover:bg-card/70',
                      )}
                    >
                      {isStoppable(it) ? (
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => togglePick(it.key)}
                          aria-label={t('agentBubble.pick', { name: label })}
                          className="size-3.5 shrink-0 accent-primary"
                        />
                      ) : (
                        <span aria-hidden className="size-3.5 shrink-0" />
                      )}
                      <button
                        type="button"
                        onClick={() => onOpen(it)}
                        className="flex min-w-0 flex-1 items-center gap-2 rounded-control text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <RowIcon it={it} workspaces={workspaces} />
                        <span className="grid min-w-0 flex-1">
                          <span className="truncate text-sm text-foreground">{label}</span>
                          <span
                            className={cn(
                              'flex min-w-0 items-baseline gap-1 overflow-hidden text-2xs whitespace-nowrap',
                              'session' in it && helperState(it.session) === 'needs-you'
                                ? 'font-semibold text-emphasis'
                                : 'text-muted-foreground',
                            )}
                          >
                            {'session' in it ? (
                              <SessionSub s={it.session} workspaces={workspaces} />
                            ) : (
                              <span className="min-w-0 truncate">{buildSubOf(it)}</span>
                            )}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
      {runMenu.menu}
    </div>
  );
}

/** A session row's second line: `working · 3/7 · Vesmon`. The count stays whole; the workspace truncates. */
function SessionSub({ s, workspaces }: { s: SessionView; workspaces: readonly Workspace[] }) {
  const { t } = useTranslation();
  const ws = s.chat ? null : workspaces.find((w) => w.id === s.workspaceId);
  return (
    <>
      <span className="shrink-0">{t(`cockpit.helper.${helperState(s)}`)}</span>
      {s.tasks && (
        <>
          <span aria-hidden>·</span>
          <TaskCount session={s} tasks={s.tasks} />
        </>
      )}
      {ws && (
        <>
          <span aria-hidden>·</span>
          <span className="min-w-0 truncate">{ws.name}</span>
        </>
      )}
    </>
  );
}

function GroupHeader({
  group,
  name,
  count,
  closed,
  onToggle,
}: {
  group: RunGroup;
  name: string;
  count: number;
  closed: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={!closed}
      aria-label={t(closed ? 'agentBubble.unfold' : 'agentBubble.fold', { group: name })}
      className={cn(
        'flex items-center gap-1.5 rounded-control px-2 py-1 text-2xs font-semibold tracking-[0.08em] uppercase hover:bg-card/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        group === 'needsYou' ? 'text-emphasis' : 'text-muted-foreground',
      )}
    >
      <ChevronDown
        aria-hidden
        className={cn('size-3 transition-transform', closed && '-rotate-90')}
      />
      <span className="flex-1 text-left">{name}</span>
      <span className="tabular-nums">{count}</span>
    </button>
  );
}

function RowIcon({ it, workspaces }: { it: RunItem; workspaces: readonly Workspace[] }) {
  if ('session' in it) {
    const ws = it.session.chat ? null : workspaces.find((w) => w.id === it.session.workspaceId);
    return (
      <span className="relative grid w-5 shrink-0 place-items-center">
        <Helper session={it.session} size="sm" showWord={false} />
        {ws && (
          <span
            aria-hidden
            className={cn(
              'absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full',
              WS_DOT[ws.color],
            )}
          />
        )}
      </span>
    );
  }
  const Icon = it.kind === 'buildChat' ? MessageCircleQuestion : Wand2;
  return (
    <span className="grid w-5 shrink-0 place-items-center text-primary-ink">
      <Icon className="size-4" aria-hidden />
    </span>
  );
}
