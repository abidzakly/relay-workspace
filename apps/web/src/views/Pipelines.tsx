import { Play } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { useLogView } from '@/lib/visuals';
import { PageTitle } from '@/components/PageTitle';
import { TimeAgo } from '@/components/TimeAgo';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { describeError } from '@/lib/api';
import { usePipeline, usePipelines } from '@/lib/ciApi';
import { useRepos, useSettings } from '@/lib/settingsApi';
import { cn } from '@/lib/utils';
import { formatDuration, StatusMark, useStatusWord } from '@/pipelines/look';
import { PipelineDetail } from '@/pipelines/PipelineDetail';
import { RunDialog } from '@/pipelines/RunDialog';
import '@/pipelines/pipelines.css';
import { PageLoader } from '@/components/loading';

const num = (v: string | null): number | null => {
  const n = v === null ? NaN : Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/**
 * Pipelines: the CI/CD each project already defines on GitLab, run and watched from here. Relay adds no CI of its own.
 * Recent pipelines on the left; the chosen one as a rail of stages, its manual deploy jobs ready to play, and the log
 * of the job you pick. On a phone the two halves are tabs.
 */
export function Pipelines() {
  const { t } = useTranslation();
  const word = useStatusWord();
  const navigate = useNavigate();
  const params = useParams();
  const [search, setSearch] = useSearchParams();
  const repos = useRepos();
  const settings = useSettings();
  const dryRun = settings.data?.dryRun === true;
  const enabled = (repos.data ?? []).filter((r) => r.enabled);
  const repo = params.repo ?? enabled[0]?.id ?? null;
  const [refFilter, setRefFilter] = useState('');
  const [ref, setRef] = useState('');
  const [runOpen, setRunOpen] = useState(false);
  const [tab, setTab] = useState<'list' | 'detail'>(() =>
    search.get('pipeline') ? 'detail' : 'list',
  );
  const pipelineId = num(search.get('pipeline'));
  const jobId = num(search.get('job'));

  // Debounce the ref filter so typing does not read GitLab on every key.
  useEffect(() => {
    const id = window.setTimeout(() => setRef(refFilter.trim()), 400);
    return () => window.clearTimeout(id);
  }, [refFilter]);

  const list = usePipelines(repo, ref);
  const items = list.data?.items ?? [];
  const chosen = pipelineId ?? items[0]?.id ?? null;
  const live = useLogView('pipelines').view === 'visual';
  const detail = usePipeline(repo, chosen, live);

  const pick = (id: number) => {
    setSearch({ pipeline: String(id) });
    setTab('detail');
  };
  const pickJob = (id: number | null) => {
    const next = new URLSearchParams(search);
    if (chosen) next.set('pipeline', String(chosen));
    if (id === null) next.delete('job');
    else next.set('job', String(id));
    setSearch(next, { replace: true });
  };

  if (repos.isSuccess && enabled.length === 0) {
    return (
      <div className="grid gap-6">
        <PageTitle>{t('pipelines.title')}</PageTitle>
        <p className="text-sm text-muted-foreground">{t('pipelines.noRepos')}</p>
      </div>
    );
  }

  const repoName = enabled.find((r) => r.id === repo)?.name;

  return (
    <div className="grid gap-6">
      <div>
        <PageTitle accent={repoName}>{t('pipelines.title')}</PageTitle>
        <p className="max-w-[65ch] text-sm text-muted-foreground">{t('pipelines.intro')}</p>
      </div>

      {dryRun && (
        <Alert variant="warning">
          <AlertTitle>{t('pipelines.dryRun.title')}</AlertTitle>
          <AlertDescription>{t('pipelines.dryRun.body')}</AlertDescription>
        </Alert>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <label className="grid min-w-48 gap-1.5 text-sm">
          <span className="type-micro">{t('pipelines.repo')}</span>
          <Select
            aria-label={t('pipelines.repo')}
            value={repo ?? ''}
            onChange={(e) => navigate(`/pipelines/${encodeURIComponent(e.target.value)}`)}
          >
            {enabled.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="grid min-w-48 flex-1 gap-1.5 text-sm sm:max-w-72">
          <span className="type-micro">{t('pipelines.refFilter')}</span>
          <Input
            value={refFilter}
            spellCheck={false}
            className="font-mono"
            placeholder={t('pipelines.refFilterAll')}
            onChange={(e) => setRefFilter(e.target.value)}
          />
        </label>
        <Button disabled={!repo} onClick={() => setRunOpen(true)}>
          <Play className="size-3.5" />
          {t('pipelines.run')}
        </Button>
      </div>

      <div
        role="tablist"
        aria-label={t('pipelines.tabs.label')}
        className="flex gap-1 rounded-full border border-hairline p-1 lg:hidden"
      >
        {(['list', 'detail'] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            className={cn(
              'flex-1 rounded-full px-3 py-1.5 text-xs font-semibold tracking-[0.04em] uppercase tactile',
              tab === k ? 'bg-foreground text-background' : 'text-muted-foreground',
            )}
            onClick={() => setTab(k)}
          >
            {t(`pipelines.tabs.${k}`)}
          </button>
        ))}
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(17rem,22rem)_minmax(0,1fr)]">
        <section
          aria-label={t('pipelines.list.label')}
          className={cn('grid content-start gap-1', tab !== 'list' && 'max-lg:hidden')}
        >
          <h2 className="type-micro mb-2">{t('pipelines.list.label')}</h2>
          {list.isPending && repo && (
            <PageLoader label={t('pipelines.list.loading')} skeleton="rows" />
          )}
          {list.isError && (
            <Alert variant="destructive">
              <AlertDescription>{describeError(list.error)}</AlertDescription>
            </Alert>
          )}
          {list.isSuccess && items.length === 0 && (
            <p className="rounded-sheet border border-dashed border-hairline p-6 text-center text-sm text-muted-foreground">
              {t('pipelines.list.empty')}
            </p>
          )}
          <ul className="grid">
            {items.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className="ci-row"
                  aria-current={p.id === chosen}
                  onClick={() => pick(p.id)}
                >
                  <StatusMark status={p.status} />
                  <span className="grid min-w-0 gap-0.5">
                    <span className="ci-ref truncate">
                      {p.ref}
                      {p.tag && (
                        <span className="type-micro ml-2 text-muted-foreground">
                          {t('pipelines.list.tag')}
                        </span>
                      )}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {word(p.status)}
                      {p.user ? ` · ${p.user}` : ''}
                      {formatDuration(p.duration) ? ` · ${formatDuration(p.duration)}` : ''}
                    </span>
                  </span>
                  <span className="grid justify-items-end gap-0.5 text-xs text-muted-foreground">
                    <span className="ci-num">#{p.id}</span>
                    <TimeAgo at={p.createdAt ? Date.parse(p.createdAt) : null} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className={cn('min-w-0', tab !== 'detail' && 'max-lg:hidden')}>
          {chosen === null && list.isSuccess && (
            <p className="text-sm text-muted-foreground">{t('pipelines.detail.pick')}</p>
          )}
          {detail.isPending && chosen !== null && (
            <PageLoader label={t('pipelines.detail.loading')} skeleton="rows" />
          )}
          {detail.isError && (
            <Alert variant="destructive">
              <AlertDescription>{describeError(detail.error)}</AlertDescription>
            </Alert>
          )}
          {detail.data && repo && (
            <PipelineDetail repo={repo} detail={detail.data} jobId={jobId} onPickJob={pickJob} />
          )}
        </section>
      </div>

      {repo && (
        <RunDialog
          key={repo}
          repo={repo}
          open={runOpen}
          onOpenChange={setRunOpen}
          initialRef={ref || ''}
          dryRun={dryRun}
          onStarted={(id) => {
            if (id) pick(id);
          }}
        />
      )}
    </div>
  );
}
