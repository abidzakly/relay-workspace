import { ArrowUp, Check, Send, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Spinner } from '@/components/loading';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { describeError } from '@/lib/api';
import { useWsRun, useWsStatus } from '@/lib/cockpitApi';
import type { SessionView } from '@/lib/sessionApi';
import { cn } from '@/lib/utils';
import { leaseRefused, mrPushPlan } from './pushMode';

/** The run's output, cut to its end (where git writes the error). */
const tail = (s: string) => s.trim().slice(-1_500);

/** Whether the MR push card can show for this session: then it owns the push, and the run bar hides its own. */
export const mrPushOwnsPush = (s: SessionView, hidden: boolean) => !hidden && s.waiting && !!s.mr;

/**
 * After a turn of a session that works on an MR (Propose changes, Fix on a thread, a restack…): the agent committed
 * without pushing, so this offers the push to the MR. Shown only while the branch has commits GitLab does not have yet;
 * a thread fix's reply card pushes by itself, so the caller hides this one then. A rewritten branch (a restack) gets a
 * force push with a lease, after a confirm. A branch that diverged from GitLab without a restack lease is out of date,
 * not rewritten: the card warns and hands it to the agent rather than offering a force push that would drop commits.
 * Hidden while the agent still plans: it has not changed anything yet.
 */
export function MrPushStep({
  s,
  wsId,
  hidden = false,
  onTellAgent,
}: {
  s: SessionView;
  wsId: string | null;
  hidden?: boolean;
  /** Unset when the session has ended. */
  onTellAgent?: ((text: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const show = mrPushOwnsPush(s, hidden) && !s.planning && !!wsId;
  const status = useWsStatus(show ? wsId : null);
  const runner = useWsRun(wsId);
  const { confirm, confirmDialog } = useConfirm();
  const [error, setError] = useState<{ output: string; refused: boolean } | null>(null);
  const [pushed, setPushed] = useState(false);
  const st = status.data;
  const mr = s.mr;
  if (!show || !mr || !st?.branch) return null;
  const plan = mrPushPlan(st, mr);
  if (plan.mode === 'none' && !pushed) return null;
  const mrPath = `/mrs/${encodeURIComponent(mr.repoId)}/${mr.iid}`;
  const force = plan.mode === 'force';

  const push = async () => {
    if (plan.mode === 'none' || plan.mode === 'stale') return;
    if (force) {
      const ok = await confirm({
        title: t('cockpit.mrPush.confirmTitle', { iid: mr.iid }),
        description: t('cockpit.mrPush.confirmBody', {
          count: plan.behind,
          ahead: plan.ahead,
        }),
        confirmLabel: t('cockpit.mrPush.force', { iid: mr.iid }),
      });
      if (!ok) return;
    }
    setError(null);
    try {
      const r = await runner.mutateAsync(plan.command);
      if (r.timedOut || r.exitCode !== 0) {
        setError({
          output: tail(r.output) || t('cockpit.mrPush.failed'),
          refused: force && leaseRefused(r.output),
        });
        return;
      }
      setPushed(true);
      void status.refetch();
    } catch (e) {
      setError({ output: describeError(e), refused: false });
    }
  };

  if (plan.mode === 'stale') {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-sm">
        <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden />
        <span className="min-w-0 flex-1">
          {t('cockpit.mrPush.stale', { count: plan.behind, ahead: plan.ahead, iid: mr.iid })}
        </span>
        {onTellAgent && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-xs"
            onClick={() =>
              onTellAgent(
                t('cockpit.mrPush.staleMessage', {
                  count: plan.behind,
                  ahead: plan.ahead,
                  iid: mr.iid,
                  branch: st.branch,
                }),
              )
            }
          >
            <Send className="size-3.5" aria-hidden />
            {t('cockpit.mrPush.tellAgent')}
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-1.5 rounded-xl border px-3 py-2 text-sm">
      {confirmDialog}
      <div className="flex flex-wrap items-center gap-2">
        {plan.mode !== 'none' ? (
          <ArrowUp
            className={cn('size-4 shrink-0', force ? 'text-warning' : 'text-muted-foreground')}
            aria-hidden
          />
        ) : (
          <Check className="size-4 shrink-0 text-success" aria-hidden />
        )}
        <span className="min-w-0 flex-1">
          {plan.mode === 'new'
            ? t('cockpit.mrPush.newBranch', { branch: st.branch, iid: mr.iid })
            : plan.mode === 'force'
              ? t('cockpit.mrPush.diverged', {
                  count: plan.ahead,
                  behind: plan.behind,
                  iid: mr.iid,
                })
              : plan.mode === 'push'
                ? t('cockpit.mrPush.ahead', { count: plan.ahead, iid: mr.iid })
                : t('cockpit.mrPush.done', { iid: mr.iid })}
        </span>
        {plan.mode !== 'none' ? (
          <Button
            size="sm"
            className={cn(
              'h-7 px-2.5 text-xs',
              force && 'bg-warning text-background hover:bg-warning/90',
            )}
            disabled={runner.isPending}
            onClick={() => void push()}
          >
            {runner.isPending ? (
              <Spinner className="size-3.5" aria-hidden />
            ) : (
              <ArrowUp className="size-3.5" aria-hidden />
            )}
            {force
              ? t('cockpit.mrPush.force', { iid: mr.iid })
              : t('cockpit.mrPush.push', { iid: mr.iid })}
          </Button>
        ) : (
          <Link to={mrPath} className="text-xs font-medium text-primary-ink hover:underline">
            {t('cockpit.mrPush.openMr', { iid: mr.iid })}
          </Link>
        )}
      </div>
      {error?.refused && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="min-w-0 flex-1">
            {t('cockpit.mrPush.leaseRefused', { iid: mr.iid })}
          </span>
          {onTellAgent && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs"
              onClick={() =>
                onTellAgent(t('cockpit.mrPush.agentMessage', { iid: mr.iid, output: error.output }))
              }
            >
              <Send className="size-3.5" aria-hidden />
              {t('cockpit.mrPush.tellAgent')}
            </Button>
          )}
        </div>
      )}
      {error && (
        <pre className="max-h-40 overflow-auto rounded-md bg-muted p-2 font-mono text-2xs whitespace-pre-wrap text-destructive">
          {error.output}
        </pre>
      )}
    </div>
  );
}
