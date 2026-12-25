import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { type ChatPr, type CockpitSession, hasMergedPr, hasUnshipped } from '@relay/shared';
import { cn } from '@/lib/utils';

/** Chips shown before "+N more". */
const VISIBLE = 4;

const DOT: Record<ChatPr['state'], string> = {
  open: 'bg-primary',
  merged: 'bg-success',
  closed: 'bg-muted-foreground',
};

/** Open PRs first, then the newest (the host appends, so later in the list is newer). */
function ordered(prs: readonly ChatPr[]): ChatPr[] {
  const rest = [...prs].reverse();
  return [...rest.filter((p) => p.state === 'open'), ...rest.filter((p) => p.state !== 'open')];
}

/** "owner/group/repo" → "repo". */
function shortRepo(repo: string): string {
  return repo.split('/').filter(Boolean).pop() ?? repo;
}

/** Ship state and PR links for the chat header: its own row, wrapping instead of running off the edge. */
export function ShipChip({
  session,
  className,
}: {
  session: Pick<CockpitSession, 'ship'>;
  className?: string;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const prs = ordered(session.ship?.prs ?? []);
  // Uncommitted or unpushed work, unless you marked the chat done.
  const unshipped = hasUnshipped(session.ship);
  if (prs.length === 0 && !unshipped) return null;

  const shown = expanded ? prs : prs.slice(0, VISIBLE);
  const hidden = prs.length - shown.length;
  const chip = 'inline-flex h-6 max-w-full items-center gap-1 rounded-full px-2 text-2xs';

  return (
    <div className={cn('flex min-w-0 flex-wrap items-center gap-1', className)}>
      {unshipped && (
        <span className={cn(chip, 'bg-warning/15 text-warning')}>
          {hasMergedPr(session.ship)
            ? t('cockpit.ship.notShippedAfterPr')
            : t('cockpit.ship.notShipped')}
        </span>
      )}
      {shown.map((pr) => {
        const full = t(`cockpit.ship.pr.${pr.state}`, { repo: pr.repo, number: pr.number });
        return (
          <a
            key={pr.url}
            href={pr.url}
            target="_blank"
            rel="noreferrer"
            title={full}
            aria-label={`${full} — ${t('cockpit.ship.openPr')}`}
            className={cn(
              chip,
              'border border-border text-foreground transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            )}
          >
            <span className={cn('size-1.5 shrink-0 rounded-full', DOT[pr.state])} aria-hidden />
            <span className="truncate">
              {shortRepo(pr.repo)}#{pr.number}
            </span>
            <ExternalLink className="size-3 shrink-0 text-muted-foreground" aria-hidden />
          </a>
        );
      })}
      {(hidden > 0 || expanded) && prs.length > VISIBLE && (
        <button
          type="button"
          className={cn(
            chip,
            'text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          )}
          aria-expanded={expanded}
          onClick={() => setExpanded((e) => !e)}
        >
          {expanded ? t('cockpit.ship.showLess') : t('cockpit.ship.more', { count: hidden })}
        </button>
      )}
    </div>
  );
}
