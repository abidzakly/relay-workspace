import { Bot, CircleSlash, History, MessagesSquare, Undo2 } from 'lucide-react';
import { Link } from 'react-router';
import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { AcCheck, Finding } from '@relay/shared';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/ui/button';
import { evidenceUrl, type useUpdateFinding } from '@/lib/testBenchApi';

/** Shared by a finding's card and its detail dialog. */

export const SEVERITY_BADGE: Record<Finding['severity'], 'destructive' | 'warning' | 'outline'> = {
  blocker: 'destructive',
  major: 'warning',
  minor: 'outline',
  cosmetic: 'outline',
};

export const STATUS_BADGE: Record<
  Finding['status'],
  'outline' | 'warning' | 'success' | 'secondary'
> = {
  open: 'outline',
  fixing: 'warning',
  fixed: 'warning',
  verified: 'success',
  wontfix: 'secondary',
};

export const isDone = (f: Finding): boolean => f.status === 'verified' || f.status === 'wontfix';

/** "From Cockpit": the finding was logged or closed from a Cockpit session; links back to that chat. */
export function OriginBadge({ f }: { f: Finding }) {
  const { t } = useTranslation();
  if (!f.originSession) return null;
  return (
    <Link
      to={`/cockpit?session=${encodeURIComponent(f.originSession)}`}
      title={t('testBench.finding.fromCockpitHint')}
      className="inline-flex focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <Badge variant="outline">
        <MessagesSquare aria-hidden /> {t('testBench.finding.fromCockpit')}
      </Badge>
    </Link>
  );
}

/** Won't fix, Reopen, Back to retest: the status moves a finding offers where it is. Null when none applies. */
export function FindingStatusActions({
  f,
  update,
  className,
}: {
  f: Finding;
  update: ReturnType<typeof useUpdateFinding>;
  className?: string;
}) {
  const { t } = useTranslation();
  const done = isDone(f);
  // A commit fixed it once: reopening or undoing a Fail returns it to the regression checks, not to the open issues.
  const retestable = f.fixCommitSha !== null;
  if (f.status !== 'open' && !done) return null;
  const set = (status: 'open' | 'fixed' | 'wontfix') =>
    update.mutate({ id: f.id, patch: { status } });
  return (
    <div className={className ?? '-ml-3 flex flex-wrap gap-1'}>
      {f.status === 'open' && (
        <Button size="sm" variant="ghost" onClick={() => set('wontfix')}>
          <CircleSlash className="size-3.5" /> {t('testBench.finding.wontFix')}
        </Button>
      )}
      {done && (
        <Button size="sm" variant="ghost" onClick={() => set(retestable ? 'fixed' : 'open')}>
          <Undo2 className="size-3.5" /> {t('testBench.finding.reopen')}
        </Button>
      )}
      {f.status === 'open' && retestable && (
        <Button size="sm" variant="ghost" onClick={() => set('fixed')}>
          <Undo2 className="size-3.5" /> {t('testBench.finding.backToRetest')}
        </Button>
      )}
    </div>
  );
}

/**
 * A click on a finding's card opens its detail, unless it lands on one of the card's own controls (Pass/Fail, edit,
 * delete, an image, a link) or comes from a dialog the card opened (React events bubble out of portals).
 */
export function opensDetail(e: MouseEvent<HTMLElement>): boolean {
  const target = e.target as HTMLElement;
  if (!e.currentTarget.contains(target)) return false;
  const control = target.closest('button, a, input, textarea, select, [role="button"]');
  return !control || control === e.currentTarget;
}

/** Who checked, on which HEAD, and the note and screen of a tick. */
export function CheckMeta({
  check,
  headSha,
}: {
  check: AcCheck | undefined;
  headSha: string | null;
}) {
  if (!check || check.state === 'untested') return null;
  const stale = check.verifiedSha !== null && headSha !== null && check.verifiedSha !== headSha;
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      {check.by === 'ai' && (
        <Badge variant="outline">
          <Bot aria-hidden /> AI
        </Badge>
      )}
      {stale && (
        <Badge variant="warning">
          <History aria-hidden /> Changed since verified
        </Badge>
      )}
      {check.note && <span className="min-w-0 [overflow-wrap:anywhere]">“{check.note}”</span>}
      {check.evidencePath && (
        <a
          href={evidenceUrl(check.evidencePath)}
          target="_blank"
          rel="noopener noreferrer"
          className="underline"
        >
          Screen
        </a>
      )}
    </span>
  );
}
