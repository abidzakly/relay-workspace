import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { structuredPatch } from 'diff';
import {
  ArrowRight,
  Bot,
  Check,
  CircleX,
  GitPullRequest,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { verifyOfState, type BuildQuickFix, type Job } from '@relay/shared';
import { AiInfo } from '@/components/AiInfo';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/loading';
import { ApiError, describeError } from '@/lib/api';
import {
  useBuildFixSession,
  useBuilds,
  useDiscardQuickFix,
  useProposeQuickFix,
  usePushFixBranch,
  useVerifyQuickFix,
} from '@/lib/buildApi';
import { sessionHref } from '@/lib/mrSessions';
import { cn } from '@/lib/utils';
import { BuildCrystal } from './BuildCrystal';
import { useBuildLog } from './useBuildLog';

/** One file of the proposal as a unified diff: removed lines red, added lines green, 3 lines of context. */
function FileDiff({ path, before, after }: { path: string; before: string | null; after: string }) {
  const { t } = useTranslation();
  const hunks = useMemo(
    () => structuredPatch(path, path, before ?? '', after, '', '', { context: 3 }).hunks,
    [path, before, after],
  );
  return (
    <figure className="overflow-hidden rounded-control border border-hairline bg-background">
      <figcaption className="flex items-center gap-2 border-b border-hairline bg-muted/40 px-2.5 py-1.5 font-mono text-xs">
        <span className="min-w-0 truncate">{path}</span>
        {before === null && <Badge variant="success">{t('builds.diagnose.quick.newFile')}</Badge>}
      </figcaption>
      <div className="max-h-80 overflow-auto font-mono text-xs leading-5">
        {hunks.map((h) => {
          let oldNo = h.oldStart;
          let newNo = h.newStart;
          return (
            <div key={`${h.oldStart}:${h.newStart}`}>
              <div className="bg-primary/5 px-2.5 text-muted-foreground">
                @@ −{h.oldStart},{h.oldLines} +{h.newStart},{h.newLines} @@
              </div>
              {h.lines.map((line, i) => {
                const kind = line[0];
                const text = line.slice(1);
                const no = kind === '-' ? oldNo++ : kind === '+' ? newNo++ : (oldNo++, newNo++);
                return (
                  <div
                    key={i}
                    className={cn(
                      'grid grid-cols-[3rem_1rem_minmax(0,1fr)] whitespace-pre',
                      kind === '+' && 'bg-success/10',
                      kind === '-' && 'bg-destructive/10',
                    )}
                  >
                    <span className="pr-2 text-right text-muted-foreground/70 select-none">
                      {no}
                    </span>
                    <span
                      aria-hidden
                      className={cn(
                        'select-none',
                        kind === '+' ? 'text-success' : kind === '-' ? 'text-destructive' : '',
                      )}
                    >
                      {kind === ' ' ? '' : kind}
                    </span>
                    <span>{text}</span>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </figure>
  );
}

/** The verify build, followed inside the panel: a small crystal, then passed (Create MR) or failed. */
function Verify({
  jobId,
  baseBranch,
  summary,
  repo,
  fromJobId,
  onCockpit,
}: {
  /** The failed build the fix is for: the branch is named after it, as the server names it. */
  fromJobId: string;
  jobId: string;
  baseBranch: string;
  summary: string;
  repo: string;
  onCockpit: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const builds = useBuilds();
  const log = useBuildLog(jobId);
  const push = usePushFixBranch();
  const [message, setMessage] = useState(`fix(build): ${summary}`.slice(0, 200));
  const job: Job | null = builds.data?.items.find((v) => v.job.id === jobId)?.job ?? null;
  const short = fromJobId.replace(/[^a-zA-Z0-9]/g, '');

  if (!job) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner className="size-3.5" aria-hidden /> {t('builds.diagnose.quick.queuedBehind')}
      </p>
    );
  }
  const status = job.status;
  return (
    <div className="grid gap-3" aria-live="polite">
      {(status === 'queued' || status === 'running') && (
        <p className="flex items-center gap-2 text-sm">
          <ShieldCheck className="size-4 text-primary-ink" aria-hidden />
          {status === 'queued'
            ? t('builds.diagnose.quick.queuedBehind')
            : t('builds.diagnose.quick.verifying', { base: baseBranch })}
        </p>
      )}
      <BuildCrystal job={job} log={log} compact />
      {status === 'failed' && (
        <div className="grid gap-2 rounded-control border border-destructive/30 bg-destructive/5 p-2.5">
          <p className="flex items-center gap-1.5 text-sm font-medium text-destructive">
            <CircleX className="size-4" aria-hidden /> {t('builds.diagnose.quick.failed')}
          </p>
          {job.error && <p className="text-xs [overflow-wrap:anywhere]">{job.error}</p>}
          <p className="text-xs text-muted-foreground">{t('builds.diagnose.quick.failedHint')}</p>
          <Button size="sm" variant="outline" className="justify-self-start" onClick={onCockpit}>
            <Bot className="size-3.5" aria-hidden /> {t('builds.diagnose.quick.openCockpit')}
          </Button>
        </div>
      )}
      {status === 'succeeded' && (
        <div className="grid gap-2.5 rounded-control border border-success/35 bg-success/[0.06] p-3">
          <p className="flex items-center gap-1.5 text-sm font-medium text-success">
            <Check className="size-4" aria-hidden /> {t('builds.diagnose.quick.passed')}
          </p>
          <label className="grid gap-1 text-xs">
            <span className="text-muted-foreground">{t('builds.diagnose.quick.message')}</span>
            <Input
              value={message}
              maxLength={200}
              className="font-mono text-xs"
              onChange={(e) => setMessage(e.target.value)}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              disabled={!message.trim() || push.isPending || push.data?.dryRun === true}
              onClick={() =>
                push.mutate(
                  { verifyJobId: jobId, message: message.trim() },
                  {
                    onSuccess: (r) => {
                      if (!r.dryRun) {
                        void navigate(
                          `/mr-create/${encodeURIComponent(repo)}?branch=${encodeURIComponent(r.branch)}`,
                        );
                      }
                    },
                  },
                )
              }
            >
              {push.isPending ? (
                <Spinner className="size-3.5" aria-hidden />
              ) : (
                <GitPullRequest className="size-3.5" aria-hidden />
              )}
              {t('builds.diagnose.quick.createMr')}
            </Button>
            <span className="text-xs text-muted-foreground">
              {t('builds.diagnose.quick.createMrHint', {
                branch: `fix/build-${repo}-${short.slice(-8).toLowerCase()}`,
              })}
            </span>
          </div>
          {push.data?.dryRun && (
            <p className="text-xs text-warning">{t('builds.diagnose.quick.dryRun')}</p>
          )}
          {push.error && <p className="text-xs text-destructive">{describeError(push.error)}</p>}
        </div>
      )}
    </div>
  );
}

/**
 * "Fix on <base>": a small fix shown as a diff before anything changes. Approve builds the base with it; only a
 * passing build can become a branch and an MR. A fix too big for a patch goes to a Cockpit agent session instead.
 */
export function QuickFix({
  job,
  baseBranch,
  onClose,
}: {
  job: Job;
  baseBranch: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const propose = useProposeQuickFix(job.id);
  const verify = useVerifyQuickFix(job.id);
  const discard = useDiscardQuickFix(job.id);
  const session = useBuildFixSession(job.id);
  const builds = useBuilds();
  // After a reload the verify build is found by its `state.verifyOf` (the list is newest first).
  const verifyJobId =
    verify.data?.jobId ??
    builds.data?.items.find((v) => verifyOfState(v.job.state) === job.id)?.job.id ??
    null;
  const close = () => {
    discard.mutate();
    onClose();
  };
  // Asked once when the panel opens; a remount (StrictMode) must not ask twice.
  const asked = useRef(false);
  const { mutate: ask } = propose;
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    // The kept proposal when there is one: no new AI call on a reload.
    ask(false);
  }, [ask]);

  const toCockpit = () =>
    session.mutate(null, {
      onSuccess: (r) => void navigate(sessionHref({ id: r.sessionId, ...r })),
    });
  const fix: BuildQuickFix | undefined = propose.data;
  const sessionError =
    session.error instanceof ApiError && session.error.code === 'no_workspace'
      ? t('builds.diagnose.noWorkspace')
      : session.error
        ? describeError(session.error)
        : null;

  return (
    <div className="grid animate-in gap-3 rounded-surface border border-foreground/15 bg-background/70 p-3 duration-300 fade-in">
      <header className="flex items-center gap-2">
        <p className="text-2xs font-semibold tracking-[0.08em] text-muted-foreground uppercase">
          {t('builds.diagnose.quick.proposal')}
        </p>
        <AiInfo feature="build-fix-edits" />
        <Button
          size="icon"
          variant="ghost"
          className="ml-auto size-7"
          aria-label={t('builds.diagnose.quick.discard')}
          title={t('builds.diagnose.quick.discard')}
          onClick={close}
        >
          <X className="size-3.5" aria-hidden />
        </Button>
      </header>

      {propose.isPending && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="size-3.5" aria-hidden /> {t('builds.diagnose.quick.writing')}
        </p>
      )}
      {propose.error && <p className="text-sm text-destructive">{describeError(propose.error)}</p>}

      {fix?.size === 'large' && (
        <div className="grid gap-2">
          <p className="text-sm">{t('builds.diagnose.quick.tooBig')}</p>
          <Button
            size="sm"
            className="justify-self-start"
            disabled={session.isPending}
            onClick={toCockpit}
          >
            {session.isPending ? (
              <Spinner className="size-3.5" aria-hidden />
            ) : (
              <Bot className="size-3.5" aria-hidden />
            )}
            {t('builds.diagnose.quick.openCockpit')}
          </Button>
        </div>
      )}

      {fix?.size === 'small' && !verifyJobId && (
        <div className="grid gap-3">
          <p className="text-sm font-medium">{fix.summary}</p>
          {fix.files.map((f) => (
            <FileDiff key={f.path} {...f} />
          ))}
          <div className="grid gap-1.5">
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={verify.isPending}
                onClick={() => verify.mutate(fix.edits)}
              >
                {verify.isPending ? (
                  <Spinner className="size-3.5" aria-hidden />
                ) : (
                  <ShieldCheck className="size-3.5" aria-hidden />
                )}
                {t('builds.diagnose.quick.approve')}
              </Button>
              <Button size="sm" variant="outline" disabled={session.isPending} onClick={toCockpit}>
                {session.isPending ? (
                  <Spinner className="size-3.5" aria-hidden />
                ) : (
                  <ArrowRight className="size-3.5" aria-hidden />
                )}
                {t('builds.diagnose.quick.cockpit')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={propose.isPending}
                onClick={() => propose.mutate(true)}
              >
                <RotateCcw className="size-3.5" aria-hidden />
                {t('builds.diagnose.quick.proposeAgain')}
              </Button>
              <Button size="sm" variant="ghost" onClick={close}>
                {t('builds.diagnose.quick.discard')}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {t('builds.diagnose.quick.approveHint', { base: baseBranch })}
            </p>
          </div>
          {verify.error && (
            <p className="text-xs text-destructive">{describeError(verify.error)}</p>
          )}
        </div>
      )}

      {fix && verifyJobId && (
        <Verify
          jobId={verifyJobId}
          baseBranch={baseBranch}
          summary={fix.summary}
          repo={job.repoId}
          fromJobId={job.id}
          onCockpit={toCockpit}
        />
      )}
      {sessionError && <p className="text-xs text-destructive">{sessionError}</p>}
    </div>
  );
}
