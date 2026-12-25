import { Bot, ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import type { Lane, PickRun, PromoteKind } from '@relay/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/api';
import { useConflictFile, useDismissPick, useResolvePick } from '@/lib/promoteApi';
import { StatusMark } from '@/pipelines/look';
import { Spinner } from '@/components/loading';
import { ShipPanel } from './ShipPanel';

const RUN_STATUS: Record<PickRun['status'], string> = {
  running: 'running',
  conflict: 'failed',
  pushing: 'running',
  done: 'success',
  failed: 'failed',
  aborted: 'canceled',
};

function Compare({
  repo,
  file,
  target,
  label,
  lane,
}: {
  repo: string;
  file: string;
  target: string;
  label: string;
  lane: Lane;
}) {
  const { t } = useTranslation();
  const q = useConflictFile(repo, file, lane);
  if (q.isPending) {
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Spinner className="size-3.5" />
      </p>
    );
  }
  if (q.isError) return <p className="text-xs text-destructive">{describeError(q.error)}</p>;
  return (
    <div className="pb-diff">
      <div className="grid gap-1">
        <p className="type-micro">{t('promote.run.ours', { target })}</p>
        <pre>{q.data?.ours ?? t('promote.run.absent')}</pre>
      </div>
      <div className="grid gap-1">
        <p className="type-micro text-emphasis">{t('promote.run.theirs', { label })}</p>
        <pre>{q.data?.theirs ?? t('promote.run.absent')}</pre>
      </div>
    </div>
  );
}

/**
 * The run under the bay: where it stands, what to do about a conflict, and what ran. A conflict stops on its MR with
 * the files listed; each file keeps pre-prod's side, takes the MR's, or is edited (here or by the agent) and marked
 * settled, then the pick continues. Skip leaves the MR out; Abort removes the worktree and the local branch.
 */
export function RunPanel({
  repo,
  run,
  kind,
}: {
  repo: string;
  run: PickRun;
  /** web: the ship button runs a pipeline; flutter: it starts a build. */
  kind: PromoteKind;
}) {
  const { t } = useTranslation();
  const lane: Lane = run.lane ?? 'preprod';
  const resolve = useResolvePick(repo, lane);
  const dismiss = useDismissPick(repo, lane);
  // The first unsettled file opens by itself: the two sides are the first thing to read.
  const [opened, setOpen] = useState<string | null | undefined>(undefined);
  const [aborting, setAborting] = useState(false);
  const step = run.steps.find((s) => s.state === 'conflict') ?? null;
  const open = opened === undefined ? (step?.conflicts[0] ?? null) : opened;
  const busy = resolve.isPending || dismiss.isPending;
  const agent = resolve.data?.sessionId
    ? `/cockpit?session=${encodeURIComponent(resolve.data.sessionId)}&ws=${encodeURIComponent(resolve.data.workspaceId ?? '')}`
    : null;

  const abortControl = aborting ? (
    <span role="group" className="flex flex-wrap items-center gap-2 text-sm">
      {t('promote.run.abortConfirm')}
      <Button
        size="sm"
        variant="destructive"
        disabled={busy}
        onClick={() => {
          setAborting(false);
          resolve.mutate({ action: 'abort' });
        }}
      >
        {t('promote.run.abortYes')}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setAborting(false)}>
        {t('promote.run.keep')}
      </Button>
    </span>
  ) : (
    <Button
      variant="ghost"
      className="text-destructive"
      disabled={busy}
      onClick={() => setAborting(true)}
    >
      {t('promote.run.abort')}
    </Button>
  );

  return (
    <section className="grid gap-5" aria-label={t('promote.run.label')} aria-live="polite">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <StatusMark status={RUN_STATUS[run.status]} />
        <span className="text-2xl font-semibold tracking-[-0.03em] uppercase">
          {t(`promote.run.status.${run.status}`)}
        </span>
        <span className="pb-label text-muted-foreground">{run.branch}</span>
      </p>

      {run.status === 'conflict' && step && (
        <div className="grid gap-4 rounded-surface border border-destructive/60 bg-card p-4 sm:p-5">
          <div className="grid gap-1">
            <h3 className="text-lg font-semibold">
              {t('promote.run.conflictTitle', { label: step.label })}
            </h3>
            <p className="max-w-[65ch] text-sm text-muted-foreground">
              {t('promote.run.conflictHelp', { target: run.target, label: step.label })}
            </p>
          </div>
          {step.conflicts.length === 0 ? (
            <p className="text-sm">{t('promote.run.settled')}</p>
          ) : (
            <ul className="grid gap-3">
              {step.conflicts.map((f) => (
                <li key={f} className="grid gap-2 border-b border-hairline pb-3">
                  <div className="pb-file">
                    <span className="pb-label">{f}</span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => resolve.mutate({ action: 'take', file: f, side: 'ours' })}
                    >
                      {t('promote.run.takeOurs', { target: run.target })}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => resolve.mutate({ action: 'take', file: f, side: 'theirs' })}
                    >
                      {t('promote.run.takeTheirs', { label: step.label })}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => resolve.mutate({ action: 'take', file: f, side: 'edited' })}
                    >
                      {t('promote.run.markEdited')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setOpen(open === f ? null : f)}
                    >
                      {open === f ? t('promote.run.hide') : t('promote.run.view')}
                    </Button>
                  </div>
                  {open === f && (
                    <Compare
                      repo={repo}
                      file={f}
                      target={run.target}
                      label={step.label}
                      lane={lane}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              disabled={busy || step.conflicts.length > 0}
              onClick={() => resolve.mutate({ action: 'continue' })}
            >
              {t('promote.run.continue')}
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => resolve.mutate({ action: 'agent' })}
            >
              <Bot className="size-3.5" />
              {t('promote.run.agent')}
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => resolve.mutate({ action: 'skip' })}
            >
              {t('promote.run.skip', { label: step.label })}
            </Button>
            <span className="ml-auto">{abortControl}</span>
          </div>
          {agent && (
            <p role="status" className="flex flex-wrap items-center gap-2 text-sm">
              {t('promote.run.agentSent')}
              <Link className="underline underline-offset-4" to={agent}>
                {t('promote.run.openAgent')}
              </Link>
            </p>
          )}
        </div>
      )}

      {run.status === 'done' && (
        <Alert variant={run.dryRun ? 'warning' : 'success'}>
          <AlertTitle>
            {run.dryRun
              ? run.mode === 'release' || run.mode === 'merge'
                ? t('promote.run.releaseDoneDry', {
                    branch: run.branch,
                    version: run.versionTo ?? '',
                  })
                : t('promote.run.doneDry')
              : t('promote.run.done')}
          </AlertTitle>
          {run.mr && (
            <AlertDescription>
              {run.mr.url ? (
                <a
                  className="inline-flex items-center gap-1.5 underline underline-offset-4"
                  href={run.mr.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink className="size-3.5" />
                  {t('promote.run.openMr', { iid: run.mr.iid })}
                </a>
              ) : (
                `!${run.mr.iid}`
              )}
            </AlertDescription>
          )}
        </Alert>
      )}

      {run.status === 'done' && run.mr && (
        <ShipPanel repo={repo} run={run} lane={lane} kind={kind} />
      )}

      {run.status === 'failed' && (
        <Alert variant="destructive">
          <AlertTitle>{t('promote.run.failedTitle')}</AlertTitle>
          <AlertDescription>{run.error}</AlertDescription>
        </Alert>
      )}

      {resolve.isError && (
        <Alert variant="destructive">
          <AlertDescription>{describeError(resolve.error)}</AlertDescription>
        </Alert>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {(run.status === 'done' || run.status === 'aborted') && (
          <Button disabled={busy} onClick={() => dismiss.mutate()}>
            {t('promote.run.again')}
          </Button>
        )}
        {run.status === 'failed' && abortControl}
        {busy && <Spinner className="size-4 text-muted-foreground" />}
      </div>

      <details className="grid gap-2">
        <summary className="type-micro cursor-pointer">{t('promote.run.log')}</summary>
        <pre className="mt-2 max-h-64 overflow-auto rounded-surface bg-terminal p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-terminal-foreground">
          {run.log.map((l) => `${new Date(l.at).toLocaleTimeString()}  ${l.line}`).join('\n')}
        </pre>
      </details>
    </section>
  );
}
