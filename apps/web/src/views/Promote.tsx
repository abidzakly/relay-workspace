import { GitPullRequestArrow, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatAgo, type Lane } from '@relay/shared';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { PageTitle } from '@/components/PageTitle';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { describeError } from '@/lib/api';
import { useWorkspaces } from '@/lib/cockpitApi';
import {
  usePickRun,
  usePredict,
  usePromoteChain,
  useRefreshChain,
  useStartPick,
  useStartPromoteMerge,
  useStartRelease,
} from '@/lib/promoteApi';
import { useRepos, useSettings } from '@/lib/settingsApi';
import { useNow } from '@/lib/useNow';
import { ConfirmPick } from '@/promote/ConfirmPick';
import { LaneSwitch } from '@/promote/LaneSwitch';
import { MergeBay } from '@/promote/MergeBay';
import { PickBay } from '@/promote/PickBay';
import { RunPanel } from '@/promote/RunPanel';
import { ChainStrip } from '@/promote/ChainStrip';
import { SettingsPanel } from '@/promote/SettingsPanel';
import '@/pipelines/pipelines.css';
import '@/promote/promote.css';
import { PageLoader } from '@/components/loading';

/**
 * Promote: merged work from the merge branch to pre-production, the way the team does it by hand, and the chain from
 * branch to deploy. Settings are detected from the project and kept on this machine.
 */
export function Promote() {
  const { t } = useTranslation();
  const now = useNow();
  const navigate = useNavigate();
  const params = useParams();
  const repos = useRepos();
  const enabled = (repos.data ?? []).filter((r) => r.enabled);
  const repo = params.repo ?? enabled[0]?.id ?? null;
  const [search, setSearch] = useSearchParams();
  const lane: Lane = search.get('lane') === 'prod' ? 'prod' : 'preprod';
  const setLane = (l: Lane) =>
    setSearch(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (l === 'prod') next.set('lane', 'prod');
        else next.delete('lane');
        next.delete('pick');
        return next;
      },
      { replace: true },
    );
  const chain = usePromoteChain(repo, lane);
  const refresh = useRefreshChain(repo ?? '', lane);
  const repoName = enabled.find((r) => r.id === repo)?.name;
  const settings = useSettings();
  const dryRun = settings.data?.dryRun === true;
  const workspaces = useWorkspaces();
  const hasWorkspace = (workspaces.data ?? []).some((w) => w.repoId === repo && w.kind === 'repo');
  const runQ = usePickRun(repo, lane);
  const run = runQ.data?.run ?? null;
  // `?pick=35608,35600` pre-patches those MRs (a link from an MR or a card).
  const [pickState, setPickState] = useState<{ repo: string | null; iids: number[] }>(() => ({
    repo,
    iids: (search.get('pick') ?? '')
      .split(',')
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0),
  }));
  const picks =
    pickState.repo === `${repo}:${lane}` || (lane === 'preprod' && pickState.repo === repo)
      ? pickState.iids
      : [];
  const setPicks = (iids: number[]) => setPickState({ repo: `${repo}:${lane}`, iids });
  const predict = usePredict(repo, picks, lane);
  const predictions = useMemo(
    () => new Map((predict.data?.items ?? []).map((p) => [p.iid, p])),
    [predict.data],
  );
  const start = useStartPick(repo ?? '', lane);
  const release = useStartRelease(repo ?? '');
  const promoteMerge = useStartPromoteMerge(repo ?? '');
  const [confirming, setConfirming] = useState(false);
  const risky = picks.filter((i) => (predictions.get(i)?.overlap.length ?? 0) > 0).length;

  if (repos.isSuccess && enabled.length === 0) {
    return (
      <div className="grid gap-6">
        <PageTitle>{t('promote.title')}</PageTitle>
        <p className="text-sm text-muted-foreground">{t('promote.noRepos')}</p>
      </div>
    );
  }
  const c = chain.data;

  return (
    <div className="grid gap-7">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div className="min-w-0">
          <PageTitle accent={repoName} className="mb-2">
            {t('promote.title')}
          </PageTitle>
          {c && (
            <p className="max-w-[60ch] text-sm text-pretty text-muted-foreground [hyphens:manual]">
              {lane === 'prod'
                ? t('promote.introProd', {
                    source: c.source.name,
                    target: c.target?.name ?? 'prod',
                  })
                : t('promote.intro', {
                    source: c.source.name,
                    target: c.target?.name ?? 'pre-prod',
                  })}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="min-w-48 text-sm">
            <span className="sr-only">{t('promote.repo')}</span>
            <Select
              aria-label={t('promote.repo')}
              value={repo ?? ''}
              onChange={(e) => navigate(`/promote/${encodeURIComponent(e.target.value)}`)}
            >
              {enabled.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          </label>
          <Button
            variant="outline"
            disabled={!repo || refresh.isPending}
            onClick={() => refresh.mutate()}
          >
            <RefreshCw
              className={refresh.isPending ? 'size-3.5 motion-safe:animate-spin' : 'size-3.5'}
            />
            {t('promote.refresh')}
          </Button>
          {c && (
            <span className="text-xs text-muted-foreground">
              {t('promote.readAt', { ago: formatAgo(now - c.readAt) })}
            </span>
          )}
        </div>
      </div>

      {repo && <LaneSwitch lane={lane} onChange={setLane} config={chain.data?.config ?? null} />}

      {chain.isPending && repo && <PageLoader label={t('promote.loading')} skeleton="rows" />}
      {chain.isError && (
        <Alert variant="destructive">
          <AlertDescription>{describeError(chain.error)}</AlertDescription>
        </Alert>
      )}

      {c && repo && (
        <>
          <ChainStrip
            repo={repo}
            chain={c}
            canRelease={hasWorkspace && run === null}
            dryRun={dryRun}
            releasing={release.isPending}
            onRelease={(version) => release.mutate(version)}
          />
          {release.isError && (
            <Alert variant="destructive">
              <AlertDescription>{describeError(release.error)}</AlertDescription>
            </Alert>
          )}
          {!c.config.targetBranch && (
            <Alert variant="warning">
              <AlertDescription>{t('promote.noTarget')}</AlertDescription>
            </Alert>
          )}
          {lane === 'prod' && c.config.targetBranch && !c.config.prodBranch && (
            <Alert variant="warning">
              <AlertDescription>{t('promote.noProd')}</AlertDescription>
            </Alert>
          )}
          {lane === 'prod' && c.target && c.config.prodStrategy === 'merge' && (
            <>
              {run ? (
                <RunPanel repo={repo} run={run} kind={c.config.kind} />
              ) : (
                <MergeBay
                  chain={c}
                  canStart={hasWorkspace}
                  dryRun={dryRun}
                  busy={promoteMerge.isPending}
                  error={promoteMerge.error}
                  onGo={(version) => promoteMerge.mutate(version)}
                />
              )}
              {!hasWorkspace && !run && (
                <p className="text-xs text-muted-foreground">
                  {t('promote.bay.needWorkspace')}{' '}
                  <Link className="underline underline-offset-4" to="/cockpit">
                    {t('promote.bay.addWorkspace')}
                  </Link>
                </p>
              )}
            </>
          )}
          {c.target && (lane === 'preprod' || c.config.prodStrategy === 'pick') && (
            <>
              <PickBay
                chain={c}
                picks={picks}
                onChange={setPicks}
                predictions={predictions}
                predicting={predict.isFetching}
                run={run}
                initialAll={search.get('all') === '1'}
              />
              {run && <RunPanel repo={repo} run={run} kind={c.config.kind} />}
              {!run && (
                <div className="pb-footer" data-bottom-bar>
                  <p className="mr-auto grid gap-0.5 text-sm">
                    <span>
                      {t('promote.bay.picked', { count: picks.length })}
                      {risky > 0 && (
                        <span className="text-destructive">
                          {' '}
                          · {t('promote.bay.risky', { count: risky })}
                        </span>
                      )}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {!hasWorkspace ? (
                        <>
                          {t('promote.bay.needWorkspace')}{' '}
                          <Link className="underline underline-offset-4" to="/cockpit">
                            {t('promote.bay.addWorkspace')}
                          </Link>
                        </>
                      ) : dryRun ? (
                        t('promote.bay.dryNote')
                      ) : null}
                    </span>
                  </p>
                  <Button
                    disabled={picks.length === 0 || !hasWorkspace}
                    onClick={() => setConfirming(true)}
                  >
                    <GitPullRequestArrow className="size-3.5" />
                    {dryRun ? t('promote.bay.rehearse') : t('promote.bay.pick')}
                  </Button>
                </div>
              )}
              <ConfirmPick
                open={confirming}
                onOpenChange={setConfirming}
                chain={c}
                picks={picks}
                dryRun={dryRun}
                busy={start.isPending}
                error={start.error}
                onGo={(version) =>
                  start.mutate(
                    { iids: picks, version },
                    {
                      onSuccess: () => {
                        setConfirming(false);
                        setPicks([]);
                      },
                    },
                  )
                }
              />
            </>
          )}
          <SettingsPanel key={`${repo}:${c.saved}`} repo={repo} config={c.config} saved={c.saved} />
        </>
      )}
    </div>
  );
}
