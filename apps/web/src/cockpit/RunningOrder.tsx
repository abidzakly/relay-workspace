import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { isConversationKind } from '@relay/shared';
import { PickRow, PickTag } from '@/components/PickRow';
import { useWorkspaces } from '@/lib/cockpitApi';
import { useSessions } from '@/lib/sessionApi';
import { useStateSnapshot } from '@/lib/stateApi';
import { cn } from '@/lib/utils';
import { useStartQueue } from '@/lib/workflowApi';

/** Where a new card goes in the order of work already running: from a branch, after a session, before one. */
export type OrderMode = 'branch' | 'after' | 'before';

/** A card that is running in an agent session or waits in the start queue. */
export interface OrderTarget {
  cardId: string;
  title: string;
  branch: string | null;
  /** `planning`: its plan is not approved yet, so a card can still go before it. */
  phase: 'planning' | 'working' | 'queued';
  /** The agent session; null for a queued card. */
  sessionId: string | null;
  workspaceId: string;
  /** The repo of that workspace (a worktree's comes from the workspace it was made from). */
  repoId: string | null;
}

/**
 * Running card sessions and queued card starts of a repo, newest first, one per card. `exclude` is the card being
 * started (or a set of them). `repoId` null = every repo.
 */
export function useOrderTargets(
  exclude: string | ReadonlySet<string> | null,
  repoId: string | null,
): OrderTarget[] {
  const workspaces = useWorkspaces().data;
  const sessions = useSessions().data;
  const queue = useStartQueue().data;
  const cards = useStateSnapshot().data?.cards;
  return useMemo(() => {
    const byId = new Map((workspaces ?? []).map((w) => [w.id, w]));
    // A worktree workspace belongs to the repo of the workspace it was made from.
    const repoOf = (id: string) => {
      const w = byId.get(id);
      return w?.repoId ?? (w?.parentId ? (byId.get(w.parentId)?.repoId ?? null) : null);
    };
    const inRepo = (ws: string) => !repoId || repoOf(ws) === repoId;
    const skip = (id: string) =>
      typeof exclude === 'string' ? id === exclude : !!exclude?.has(id);
    const card = (id: string) => cards?.find((c) => c.id === id);
    const out = new Map<string, OrderTarget>();
    for (const s of [...(sessions ?? [])].sort((a, b) => b.startedAt - a.startedAt)) {
      if (!s.cardId || skip(s.cardId) || out.has(s.cardId)) continue;
      if (!isConversationKind(s.kind) || (s.state === 'exited' && !s.restorable)) continue;
      if (!inRepo(s.workspaceId)) continue;
      const c = card(s.cardId);
      out.set(s.cardId, {
        cardId: s.cardId,
        title: c?.title ?? s.title,
        branch: c?.branchName ?? null,
        phase: s.planning ? 'planning' : 'working',
        sessionId: s.id,
        workspaceId: s.workspaceId,
        repoId: repoOf(s.workspaceId),
      });
    }
    for (const q of queue ?? []) {
      if (q.status !== 'queued' && q.status !== 'starting') continue;
      if (skip(q.cardId) || out.has(q.cardId) || !inRepo(q.workspaceId)) continue;
      out.set(q.cardId, {
        cardId: q.cardId,
        title: q.cardTitle,
        branch: card(q.cardId)?.branchName ?? null,
        phase: 'queued',
        sessionId: null,
        workspaceId: q.workspaceId,
        repoId: repoOf(q.workspaceId),
      });
    }
    return [...out.values()];
  }, [sessions, queue, cards, exclude, repoId, workspaces]);
}

export function OrderModePicker({
  value,
  onChange,
  disabled,
}: {
  value: OrderMode;
  onChange: (m: OrderMode) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const modes: OrderMode[] = ['branch', 'after', 'before'];
  return (
    <div
      role="radiogroup"
      aria-label={t('cockpit.startCard.order.legend')}
      className="flex h-8 items-center rounded-control border border-hairline p-0.5"
    >
      {modes.map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={value === m}
          disabled={disabled}
          onClick={() => onChange(m)}
          className={cn(
            'h-full flex-1 rounded-[2px] px-2 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            value === m
              ? 'bg-primary text-primary-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {t(`cockpit.startCard.order.${m}`)}
        </button>
      ))}
    </div>
  );
}

/** The cards to go after (any) or before (only one still planning). */
export function OrderTargetList({
  mode,
  targets,
  value,
  onChange,
}: {
  mode: 'after' | 'before';
  targets: readonly OrderTarget[];
  /** The picked card id. */
  value: string | null;
  onChange: (cardId: string) => void;
}) {
  const { t } = useTranslation();
  if (targets.length === 0) {
    return <p className="text-xs text-muted-foreground">{t('cockpit.startCard.order.none')}</p>;
  }
  return (
    <div className="grid max-h-52 gap-1.5 overflow-y-auto p-0.5">
      {targets.map((x) => {
        const blocked = mode === 'before' && x.phase !== 'planning';
        return (
          <PickRow
            key={x.cardId}
            size="sm"
            selected={value === x.cardId}
            onSelect={() => onChange(x.cardId)}
            disabled={blocked}
            title={x.title}
            meta={
              blocked ? (
                t('cockpit.startCard.order.notPlanning')
              ) : (
                <span className="font-mono">{x.branch ?? t('cockpit.startCard.noBranch')}</span>
              )
            }
            trailing={
              <PickTag em={x.phase === 'planning'}>
                {t(`cockpit.startCard.order.${x.phase}`)}
              </PickTag>
            }
            pickedLabel=""
          />
        );
      })}
    </div>
  );
}
