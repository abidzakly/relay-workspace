import { useTranslation } from 'react-i18next';
import { type ChatPr, type CockpitSession, hasMergedPr, shipStatus } from '@relay/shared';
import { cn } from '@/lib/utils';

type PrLabelKey = 'open' | 'review' | 'conflict' | 'checks' | 'closed' | 'merged';

function prLabel(pr: ChatPr): { key: PrLabelKey; tone: 'warn' | 'muted' | 'bad' | 'ok' } {
  if (pr.state === 'merged') return { key: 'merged', tone: 'ok' };
  if (pr.state === 'closed') return { key: 'closed', tone: 'muted' };
  if (pr.mergeable === 'conflict') return { key: 'conflict', tone: 'bad' };
  if (pr.checks === 'fail') return { key: 'checks', tone: 'bad' };
  if (pr.review === 'required' || pr.review === 'changes') return { key: 'review', tone: 'warn' };
  return { key: 'open', tone: 'warn' };
}

const PR_TITLE: Record<PrLabelKey, `cockpit.ship.pr.${PrLabelKey}`> = {
  open: 'cockpit.ship.pr.open',
  review: 'cockpit.ship.pr.review',
  conflict: 'cockpit.ship.pr.conflict',
  checks: 'cockpit.ship.pr.checks',
  closed: 'cockpit.ship.pr.closed',
  merged: 'cockpit.ship.pr.merged',
};

const PR_SHORT: Record<PrLabelKey, `cockpit.ship.pr.${PrLabelKey}Short`> = {
  open: 'cockpit.ship.pr.openShort',
  review: 'cockpit.ship.pr.reviewShort',
  conflict: 'cockpit.ship.pr.conflictShort',
  checks: 'cockpit.ship.pr.checksShort',
  closed: 'cockpit.ship.pr.closedShort',
  merged: 'cockpit.ship.pr.mergedShort',
};

/** Compact PR / ship state on a chat row. */
export function ShipBadge({
  session,
}: {
  session: Pick<
    CockpitSession,
    | 'ship'
    | 'state'
    | 'waiting'
    | 'asking'
    | 'seen'
    | 'exitCode'
    | 'lastOutputAt'
    | 'restorable'
    | 'startedAt'
    | 'tasks'
  >;
}) {
  const { t } = useTranslation();
  const status = shipStatus(session);
  const pr =
    [...(session.ship?.prs ?? [])].reverse().find((p) => p.state === 'open') ??
    session.ship?.prs?.at(-1);
  if (status === 'done' || status === 'running') return null;

  if (status === 'unshipped') {
    return (
      <span
        className="shrink-0 rounded-full bg-warning/15 px-1.5 text-2xs text-warning"
        title={
          hasMergedPr(session.ship)
            ? t('cockpit.ship.notShippedAfterPr')
            : t('cockpit.ship.notShipped')
        }
      >
        {t('cockpit.ship.notShippedShort')}
      </span>
    );
  }

  if (!pr) return null;
  const { key, tone } = prLabel(pr);
  return (
    <span
      className={cn(
        'shrink-0 max-w-[9rem] truncate rounded-full px-1.5 font-mono text-2xs',
        tone === 'bad' && 'bg-destructive/15 text-destructive',
        tone === 'warn' && 'bg-warning/15 text-warning',
        tone === 'muted' && 'bg-muted text-muted-foreground',
        tone === 'ok' && 'bg-moss/15 text-moss',
      )}
      title={t(PR_TITLE[key], { repo: pr.repo, number: pr.number })}
    >
      {pr.repo.split('/').pop()}#{pr.number} · {t(PR_SHORT[key])}
    </span>
  );
}
