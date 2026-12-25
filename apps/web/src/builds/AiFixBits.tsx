import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { ArrowRight, Check, Wand2 } from 'lucide-react';
import { aiFixedOfState, type Job } from '@relay/shared';
import { AiInfo } from '@/components/AiInfo';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/loading';
import { GeneratedBy } from '@/components/GeneratedBy';
import { ApiError, describeError } from '@/lib/api';
import { useAiRetryBuild, useCarryToMr } from '@/lib/buildApi';
import { sessionHref } from '@/lib/mrSessions';

/** The error of a QA preview's local merge conflict, the failure "Fix with AI & retry" always handles. */
export const isPreviewConflict = (job: Job) =>
  job.status === 'failed' && (job.error ?? '').startsWith('integration_conflict');

/** "Fix with AI & retry" on a failed QA preview: AI fixes the preview locally, then it builds again. */
export function AiRetryButton({
  job,
  variant = 'default',
}: {
  job: Job;
  variant?: 'default' | 'outline';
}) {
  const { t } = useTranslation();
  const retry = useAiRetryBuild(job.id);
  return (
    <span className="inline-grid gap-1">
      <Button
        size="sm"
        variant={variant}
        title={t('builds.row.fixRetryHint')}
        disabled={retry.isPending || retry.isSuccess}
        onClick={() => retry.mutate()}
      >
        {retry.isPending ? (
          <Spinner className="size-3.5" aria-hidden />
        ) : retry.isSuccess ? (
          <Check className="size-3.5" aria-hidden />
        ) : (
          <Wand2 className="size-3.5" aria-hidden />
        )}
        {t('builds.row.fixRetry')}
      </Button>
      <AiInfo feature="build-resolve-conflict" className="justify-self-start" />
      {retry.isPending && (
        <span className="text-2xs text-muted-foreground" role="status">
          {t('builds.row.fixing')}
        </span>
      )}
      {retry.isSuccess && (
        <span className="text-2xs text-success" role="status">
          {t('builds.diagnose.queued')}
        </span>
      )}
      {retry.error && (
        <span className="max-w-72 text-2xs text-destructive">
          {retry.error instanceof ApiError && retry.error.code === 'ai_fix_too_big'
            ? t('builds.diagnose.tooBig')
            : describeError(retry.error)}
        </span>
      )}
    </span>
  );
}

/** A preview AI changed: the files, what it did, and a way to bring each MR's fix to its real branch. */
export function AiFixedNote({ job }: { job: Job }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const carry = useCarryToMr(job.id);
  const fixed = aiFixedOfState(job.state);
  if (!fixed) return null;
  const iids = [...new Set(fixed.files.flatMap((f) => (f.iid ? [f.iid] : [])))];
  // The files are resolved in one run: the first one that names its agent speaks for all.
  const by = fixed.files.find((f) => f.generatedBy)?.generatedBy;
  return (
    <div className="grid gap-2 rounded-control border border-warning/35 bg-warning/[0.06] p-2.5">
      <p className="flex flex-wrap items-center gap-2 text-xs">
        <Badge variant="warning">
          <Wand2 className="size-3" aria-hidden /> {t('builds.row.aiFixed')}
        </Badge>
        <span className="text-muted-foreground">{t('builds.row.aiFixedTitle')}</span>
      </p>
      <ul className="grid gap-1 text-xs">
        {fixed.files.map((f) => (
          <li key={f.path} className="flex min-w-0 flex-wrap gap-x-2">
            <span className="font-mono wrap-anywhere">{f.path}</span>
            {f.iid && <span className="text-muted-foreground">!{f.iid}</span>}
            {f.note && <span className="text-muted-foreground">· {f.note}</span>}
          </li>
        ))}
      </ul>
      {by && <GeneratedBy by={by} />}
      {iids.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {iids.map((iid) => (
            <Button
              key={iid}
              size="sm"
              variant="outline"
              disabled={carry.isPending}
              onClick={() =>
                carry.mutate(iid, {
                  onSuccess: (r) => void navigate(sessionHref({ id: r.sessionId, ...r })),
                })
              }
            >
              {carry.isPending && carry.variables === iid ? (
                <Spinner className="size-3.5" aria-hidden />
              ) : (
                <ArrowRight className="size-3.5" aria-hidden />
              )}
              {t('builds.row.applyToMr', { iid })}
            </Button>
          ))}
        </div>
      )}
      {carry.error && (
        <p className="text-xs text-destructive">
          {carry.error instanceof ApiError && carry.error.code === 'no_workspace'
            ? t('builds.diagnose.noWorkspace')
            : describeError(carry.error)}
        </p>
      )}
    </div>
  );
}
