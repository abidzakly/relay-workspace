import { ExternalLink, Gem, Play, RotateCcw, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ciIsActive,
  DEFAULT_PROTECTED_JOB_RE,
  type CiJob,
  type CiPipelineDetail,
  type CiWriteResult,
} from '@relay/shared';
import { CrystalTrigger } from '@/components/glass/CrystalTrigger';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { TimeAgo } from '@/components/TimeAgo';
import { describeError } from '@/lib/api';
import { useCiAction, useCiEstimates, type CiAction } from '@/lib/ciApi';
import { useLogView } from '@/lib/visuals';
import { ModeSwitch } from '@/components/ModeSwitch';
import { PipelineForge } from './PipelineForge';
import { usePromoteConfig } from '@/lib/promoteApi';
import { JobLog } from './JobLog';
import { formatDuration, StatusMark, useStatusWord } from './look';
import { Spinner } from '@/components/loading';
import { prefersStill } from '@/lib/lightweight';

const PASSED = new Set(['success', 'skipped', 'manual']);
const playable = (j: CiJob) => !j.bridge && (j.status === 'manual' || j.status === 'scheduled');
/** No log exists yet: the job has not started. */
const neverRan = (j: CiJob) =>
  j.startedAt === null && ['manual', 'scheduled', 'created', 'skipped'].includes(j.status);
const finished = (j: CiJob) =>
  !j.bridge && !ciIsActive(j.status) && !playable(j) && j.status !== 'created';

/** One action's outcome in words: the audit number, and whether anything was really sent. */
function Outcome({ result, error }: { result: CiWriteResult | undefined; error: unknown }) {
  const { t } = useTranslation();
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{describeError(error)}</AlertDescription>
      </Alert>
    );
  }
  if (!result) return null;
  return (
    <p role="status" className="text-xs text-muted-foreground">
      {result.dryRun
        ? t('pipelines.result.dry', { id: result.auditId })
        : t('pipelines.result.ok', { id: result.auditId })}
    </p>
  );
}

/**
 * One pipeline: its stages as columns on a rail, joined at the top by a line that inks as each stage passes, every job a
 * stop with its mark and word. Manual jobs carry their Play pill; a protected deploy (production) plays only after the
 * hold. The chosen job's actions and log follow under the rail.
 */
export function PipelineDetail({
  repo,
  detail,
  jobId,
  onPickJob,
}: {
  repo: string;
  detail: CiPipelineDetail;
  jobId: number | null;
  onPickJob: (id: number | null) => void;
}) {
  const { t } = useTranslation();
  const word = useStatusWord();
  const action = useCiAction(repo);
  const logView = useLogView('pipelines');
  const visual = logView.view === 'visual';
  const estimates = useCiEstimates(repo, visual ? detail.pipeline.id : null);
  const { pipeline, stages } = detail;
  const jobs = stages.flatMap((s) => s.jobs);
  const job = jobs.find((j) => j.id === jobId) ?? null;
  const promoteConfig = usePromoteConfig(repo);
  const protectedNames = promoteConfig.data?.saved ? promoteConfig.data.config.protectedJobs : [];
  const isProtected = (j: CiJob) =>
    protectedNames.length > 0
      ? protectedNames.includes(j.name)
      : DEFAULT_PROTECTED_JOB_RE.test(j.name);
  const live = ciIsActive(pipeline.status);
  const anyFailed = jobs.some((j) => j.status === 'failed' || j.status === 'canceled');
  const run = (a: CiAction) => action.mutate(a);
  const busy = action.isPending;
  /** One-tap writes that deploy or stop work ask once, inline, next to what they act on. */
  const [confirming, setConfirming] = useState<
    { kind: 'play'; jobId: number } | { kind: 'cancelPipeline' } | null
  >(null);
  const panel = useRef<HTMLDivElement>(null);
  const userPicked = useRef(false);
  const pickJob = (id: number | null) => {
    userPicked.current = true;
    onPickJob(id);
  };
  // On a phone the actions and log sit far below the tapped stop: bring them into view after a pick.
  useEffect(() => {
    if (!userPicked.current || jobId === null) return;
    userPicked.current = false;
    if (!window.matchMedia('(max-width: 1023px)').matches) return;
    const reduced = prefersStill();
    panel.current?.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
  }, [jobId]);
  const confirmThen = (a: CiAction) => {
    setConfirming(null);
    run(a);
  };

  return (
    <div className="grid gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid gap-2">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <StatusMark status={pipeline.status} />
            <span className="text-2xl font-semibold tracking-[-0.03em] uppercase">
              {word(pipeline.status)}
            </span>
            <span className="ci-num text-sm text-muted-foreground">#{pipeline.id}</span>
          </p>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <span className="ci-ref text-foreground">{pipeline.ref}</span>
            {pipeline.tag && <span className="type-micro">{t('pipelines.list.tag')}</span>}
            <span className="ci-num">{pipeline.sha.slice(0, 8)}</span>
            {pipeline.user && <span>{t('pipelines.list.by', { user: pipeline.user })}</span>}
            <TimeAgo at={pipeline.createdAt ? Date.parse(pipeline.createdAt) : null} />
            {formatDuration(pipeline.duration) && (
              <span className="ci-num">{formatDuration(pipeline.duration)}</span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {live && confirming?.kind !== 'cancelPipeline' && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setConfirming({ kind: 'cancelPipeline' })}
            >
              <Square className="size-3.5" />
              {t('pipelines.detail.cancel')}
            </Button>
          )}
          {live && confirming?.kind === 'cancelPipeline' && (
            <span role="group" className="flex flex-wrap items-center gap-2 text-sm">
              <span>{t('pipelines.confirm.cancelPipeline', { id: pipeline.id })}</span>
              <Button
                size="sm"
                variant="destructive"
                disabled={busy}
                onClick={() => confirmThen({ kind: 'cancelPipeline', id: pipeline.id })}
              >
                {t('pipelines.confirm.yesCancel')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                {t('pipelines.confirm.keep')}
              </Button>
            </span>
          )}
          {!live && anyFailed && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => run({ kind: 'retryPipeline', id: pipeline.id })}
            >
              <RotateCcw className="size-3.5" />
              {t('pipelines.detail.retry')}
            </Button>
          )}
          {pipeline.webUrl && (
            <Button size="sm" variant="ghost" asChild>
              <a href={pipeline.webUrl} target="_blank" rel="noreferrer">
                <ExternalLink className="size-3.5" />
                {t('pipelines.detail.open')}
              </a>
            </Button>
          )}
        </div>
      </header>

      {logView.canSwitch && (
        <ModeSwitch
          className="justify-self-start"
          label={t('pipelines.forge.viewLabel')}
          options={[
            { value: 'visual', label: t('pipelines.forge.visual') },
            { value: 'raw', label: t('pipelines.forge.rail') },
          ]}
          value={logView.view}
          onChange={logView.setView}
        />
      )}

      {visual ? (
        <PipelineForge
          detail={detail}
          estimates={estimates.data}
          jobId={jobId}
          onPickJob={pickJob}
        />
      ) : (
        <ol className="ci-rail" aria-label={t('pipelines.detail.stagesLabel', { id: pipeline.id })}>
          {stages.map((stage) => {
            const passed = stage.jobs.every((j) => PASSED.has(j.status) || j.allowFailure);
            const stageStatus = stage.jobs.some((j) => j.status === 'failed' && !j.allowFailure)
              ? 'failed'
              : stage.jobs.some((j) => ciIsActive(j.status) && j.status !== 'created')
                ? 'running'
                : stage.jobs.every((j) => j.status === 'success' || j.status === 'skipped')
                  ? 'success'
                  : stage.jobs.some((j) => j.status === 'manual')
                    ? 'manual'
                    : (stage.jobs[0]?.status ?? 'created');
            return (
              <li key={stage.name} className="ci-stage" data-passed={passed}>
                <div className="ci-stage-head">
                  <StatusMark status={stageStatus} />
                  <span className="type-micro max-w-[70%] truncate">{stage.name}</span>
                  <span className="ci-stage-rule" aria-hidden />
                </div>
                <ul className="grid gap-1.5">
                  {stage.jobs.map((j) => {
                    const dur = formatDuration(j.duration);
                    return (
                      <li key={j.id} className="grid">
                        <div className="ci-job" data-picked={j.id === jobId}>
                          <StatusMark status={j.status} />
                          <button
                            type="button"
                            className="grid min-w-0 text-left outline-none"
                            aria-pressed={j.id === jobId}
                            onClick={() => pickJob(j.id === jobId ? null : j.id)}
                          >
                            <span
                              className="line-clamp-2 text-sm font-medium break-words"
                              title={j.name}
                            >
                              {j.name}
                            </span>
                            <span className="truncate text-xs text-muted-foreground">
                              {word(j.status)}
                              {dur ? ` · ${dur}` : ''}
                              {j.allowFailure ? ` · ${t('pipelines.detail.allowFailure')}` : ''}
                              {j.bridge ? ` · ${t('pipelines.detail.trigger')}` : ''}
                            </span>
                          </button>
                          {playable(j) &&
                            (isProtected(j) ? (
                              <Button
                                size="sm"
                                variant="outline"
                                className="size-7 px-0"
                                aria-label={`${t('pipelines.job.play')} ${j.name}`}
                                title={`${t('pipelines.job.play')} ${j.name}`}
                                onClick={() => pickJob(j.id)}
                              >
                                <Gem className="size-3.5" />
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                className="size-7 px-0"
                                disabled={busy}
                                aria-label={`${t('pipelines.job.play')} ${j.name}`}
                                title={`${t('pipelines.job.play')} ${j.name}`}
                                onClick={() => setConfirming({ kind: 'play', jobId: j.id })}
                              >
                                <Play className="size-3.5" />
                              </Button>
                            ))}
                        </div>
                        {confirming?.kind === 'play' && confirming.jobId === j.id && (
                          <div
                            role="group"
                            className="mt-1 flex flex-wrap items-center gap-2 rounded-control border border-foreground bg-popover px-2.5 py-2 text-sm"
                          >
                            <span className="mr-auto">
                              {t('pipelines.confirm.play', { name: j.name })}
                            </span>
                            <Button
                              size="sm"
                              className="h-7"
                              disabled={busy}
                              onClick={() =>
                                confirmThen({ kind: 'play', jobId: j.id, variables: [] })
                              }
                            >
                              {t('pipelines.confirm.yesPlay')}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7"
                              onClick={() => setConfirming(null)}
                            >
                              {t('pipelines.confirm.keep')}
                            </Button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          })}
        </ol>
      )}

      <Outcome result={action.data} error={action.error} />

      <div ref={panel} className="scroll-mt-4" />
      {job && playable(job) && isProtected(job) && (
        <section className="grid gap-2 rounded-surface border border-hairline bg-card px-4 pt-4 pb-5 sm:px-6">
          <p className="text-sm text-muted-foreground">
            {t('pipelines.job.protectedNote', { name: job.name })}
          </p>
          <div className="w-full max-w-[34rem]">
            <CrystalTrigger
              ready={playable(job)}
              busy={busy}
              failed={action.isError}
              labels={[job.name]}
              action={t('pipelines.job.holdAction', { name: job.name })}
              lockedHint={t('pipelines.job.holdLocked')}
              onFire={() => run({ kind: 'play', jobId: job.id, variables: [] })}
            />
          </div>
        </section>
      )}

      {job && (
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {visual &&
              playable(job) &&
              !isProtected(job) &&
              (confirming?.kind === 'play' && confirming.jobId === job.id ? (
                <span role="group" className="flex flex-wrap items-center gap-2 text-sm">
                  <span>{t('pipelines.confirm.play', { name: job.name })}</span>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => confirmThen({ kind: 'play', jobId: job.id, variables: [] })}
                  >
                    {t('pipelines.confirm.yesPlay')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                    {t('pipelines.confirm.keep')}
                  </Button>
                </span>
              ) : (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => setConfirming({ kind: 'play', jobId: job.id })}
                >
                  <Play className="size-3.5" />
                  {t('pipelines.job.play')}
                </Button>
              ))}
            {ciIsActive(job.status) && !job.bridge && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => run({ kind: 'cancelJob', jobId: job.id })}
              >
                <Square className="size-3.5" />
                {t('pipelines.job.cancel')}
              </Button>
            )}
            {finished(job) && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => run({ kind: 'retryJob', jobId: job.id })}
              >
                <RotateCcw className="size-3.5" />
                {t('pipelines.job.retry')}
              </Button>
            )}
            {busy && <Spinner className="size-4 text-muted-foreground" />}
          </div>
          {job.bridge || neverRan(job) ? (
            <p className="text-sm text-muted-foreground">{t('pipelines.log.notRun')}</p>
          ) : (
            <JobLog key={job.id} repo={repo} job={job} />
          )}
        </div>
      )}
      {!job && <p className="text-sm text-muted-foreground">{t('pipelines.log.none')}</p>}
    </div>
  );
}
