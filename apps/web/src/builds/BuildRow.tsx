import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Printer, Download, Sparkles } from 'lucide-react';
import {
  diagnosisOfState,
  previewItemsOfState,
  type BuildView,
  type JobStatus,
} from '@relay/shared';
import { AiInfo } from '@/components/AiInfo';
import { Badge } from '@/components/Badge';
import { TimeAgo } from '@/components/TimeAgo';
import { Button } from '@/components/ui/button';
import { ShareControls } from './ShareControls';
import { SigningUpload } from './SigningUpload';
import { WRAP_BADGE } from '@/components/MrBits';
import { DiagnosisPanel, signingAnchor } from './DiagnosisPanel';
import { AiFixedNote, AiRetryButton, isPreviewConflict } from './AiFixBits';

const STATUS: Record<
  JobStatus,
  { label: string; variant: 'default' | 'secondary' | 'success' | 'destructive' | 'outline' }
> = {
  queued: { label: 'queued', variant: 'secondary' },
  running: { label: 'running', variant: 'default' },
  paused: { label: 'paused', variant: 'secondary' },
  succeeded: { label: 'succeeded', variant: 'success' },
  failed: { label: 'failed', variant: 'destructive' },
  cancelled: { label: 'cancelled', variant: 'outline' },
};

function formatSize(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}

function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function BuildRow({
  view,
  repoName,
  selected,
  cancelPending,
  dryRun,
  onShowLog,
  onCancel,
  onRetryFlavor,
  newestOfRepo,
  baseBranch,
}: {
  view: BuildView;
  repoName: string;
  selected: boolean;
  cancelPending: boolean;
  /** The dry-run setting now. It decides what an upload or share would do, whatever the build was. */
  dryRun: boolean;
  onShowLog: () => void;
  onCancel: () => void;
  /** Only when this job failed because its flavor must be chosen, which a repo with no clone finds out only here. */
  onRetryFlavor: (() => void) | null;
  /** Only the repo's latest job offers fixes for its failure: older ones in the history are over. */
  newestOfRepo: boolean;
  /** The repo's base branch, named on "Fix on <base>". */
  baseBranch: string;
}) {
  const { t } = useTranslation();
  const { job, artifacts, cancelling, queuePosition } = view;
  // A diagnosis kept on the job opens again after a reload.
  const [analyzing, setAnalyzing] = useState(
    () => job.status === 'failed' && diagnosisOfState(job.state) !== null,
  );
  const status = STATUS[job.status];
  const active = job.status === 'queued' || job.status === 'running';
  const ended = job.finishedAt ?? job.updatedAt;
  const preview = previewItemsOfState(job.state);
  // A preview's own conflict: AI fixes it locally right here; the analysis stays one click away.
  const fixable = isPreviewConflict(job) && newestOfRepo && job.parentJobId === null;

  return (
    <li className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 border-b py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        {active && <Printer aria-hidden className="size-4 text-primary-ink" />}
        <Badge variant={status.variant}>{cancelling ? 'cancelling' : status.label}</Badge>
        <span className="min-w-0 font-medium wrap-anywhere">{repoName}</span>
        <Badge variant="outline" className={WRAP_BADGE}>
          {job.mode}
        </Badge>
        {job.flavor && (
          <span className="min-w-0 font-mono text-xs wrap-anywhere">{job.flavor}</span>
        )}
        {job.version && (
          <span className="min-w-0 font-mono text-xs wrap-anywhere">v{job.version}</span>
        )}
        {job.dryRun && <Badge variant="warning">dry run</Badge>}
        {job.parentJobId && <Badge variant="secondary">from a release</Badge>}
        {preview.length > 0 && <Badge variant="warning">{t('builds.row.qaPreview')}</Badge>}
        <span className="text-xs text-muted-foreground">
          {queuePosition !== null && `#${queuePosition} in line, `}
          {active ? (
            <>
              added <TimeAgo at={job.createdAt} />
            </>
          ) : (
            <>
              <TimeAgo at={ended} />
              {job.startedAt !== null && `, took ${formatDuration(ended - job.startedAt)}`}
            </>
          )}
        </span>
        <span className="ml-auto flex flex-wrap items-start gap-2">
          {fixable && <AiRetryButton job={job} />}
          {job.status === 'failed' && (
            <Button
              size="sm"
              variant={analyzing ? 'secondary' : fixable ? 'outline' : 'default'}
              aria-expanded={analyzing}
              title={t('builds.row.analyzeHint')}
              onClick={() => setAnalyzing((on) => !on)}
            >
              <Sparkles className="size-3.5" aria-hidden />
              {analyzing ? t('builds.row.hideAnalysis') : t('builds.row.analyze')}
            </Button>
          )}
          {job.status === 'failed' && (
            <AiInfo feature={['build-diagnose', 'build-diagnose-chat']} className="self-center" />
          )}
          <Button
            size="sm"
            variant={selected ? 'secondary' : 'outline'}
            aria-pressed={selected}
            onClick={onShowLog}
          >
            {t('builds.row.log')}
          </Button>
          {active && (
            <Button
              size="sm"
              variant="destructive"
              disabled={cancelling || cancelPending}
              onClick={onCancel}
            >
              {t('builds.row.cancel')}
            </Button>
          )}
        </span>
      </div>
      {preview.length > 0 && (
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {t('builds.row.previewLocal', {
            items: preview.map((m) => (m.iid === null ? m.branch : `!${m.iid}`)).join(', '),
          })}
        </p>
      )}
      {job.error && (
        <p className="text-sm [overflow-wrap:anywhere] text-destructive">{job.error}</p>
      )}
      <AiFixedNote job={job} />
      {analyzing && job.status === 'failed' && (
        <DiagnosisPanel view={view} baseBranch={baseBranch} onChooseFlavor={onRetryFlavor} />
      )}
      {onRetryFlavor && (
        <div>
          <Button size="sm" variant="outline" onClick={onRetryFlavor}>
            Choose a flavor and build again
          </Button>
        </div>
      )}
      {job.status === 'failed' && newestOfRepo && (
        <div id={signingAnchor(job.id)} className="scroll-mt-24">
          <SigningUpload
            repo={job.repoId}
            error={job.error}
            next={job.parentJobId ? 'Resume the release in Release.' : 'Build again.'}
          />
        </div>
      )}
      {job.status === 'succeeded' && artifacts.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {job.dryRun ? 'Dry run: nothing was built.' : 'This build recorded no files.'}
        </p>
      )}
      {artifacts.length > 0 && (
        <ul className="grid gap-1 text-sm">
          {artifacts.map((a) => (
            <li key={a.fileName} className="flex flex-wrap items-center gap-2">
              {a.available ? (
                <a href={a.url} download className="inline-flex items-center gap-1 underline">
                  <Download className="size-3.5" aria-hidden />
                  {a.fileName}
                </a>
              ) : (
                <span className="text-muted-foreground">{a.fileName} (no longer on disk)</span>
              )}
              <span className="text-xs text-muted-foreground">{formatSize(a.sizeBytes)}</span>
            </li>
          ))}
        </ul>
      )}
      {view.share.eligible && <ShareControls view={view} dryRun={dryRun} />}
    </li>
  );
}
