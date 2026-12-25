import { Check, GitMerge, Hammer, Play, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import {
  FlavorDetectionSchema,
  type FlavorDetection,
  type Lane,
  type PickRun,
  type PromoteKind,
  type ShipRequest,
} from '@relay/shared';
import { CrystalTrigger } from '@/components/glass/CrystalTrigger';
import { Spinner } from '@/components/loading';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ApiError, describeError } from '@/lib/api';
import { useMergeRunMr, useRunHead, useShip } from '@/lib/promoteApi';
import { cn } from '@/lib/utils';

/**
 * After the promotion MR opened: merge it, then start what deploys it, from the branch's newest commit. Three stations
 * read left to right (MR opened, merged, shipped), each lighting up as it is reached. The ship action is a hold, as for
 * builds and protected deploys: it starts a real pipeline or build on a release branch.
 */
export function ShipPanel({
  repo,
  run,
  lane,
  kind,
}: {
  repo: string;
  run: PickRun;
  lane: Lane;
  kind: PromoteKind;
}) {
  const { t } = useTranslation();
  const merge = useMergeRunMr(repo, lane);
  const merged = !!run.merged;
  const head = useRunHead(repo, lane, merged);
  const ship = useShip(repo, lane);
  const [asking, setAsking] = useState(false);
  const [flavors, setFlavors] = useState<FlavorDetection | null>(null);
  const shipped = run.ship ?? [];
  const h = head.data?.head ?? null;
  const ready = merged && !!h && h.containsMerge;
  const actions: ShipRequest['kind'][] =
    kind === 'web' ? ['pipeline'] : kind === 'flutter' ? ['build'] : ['pipeline', 'build'];

  const go = (req: ShipRequest) => {
    setFlavors(null);
    ship.mutate(req, {
      onError: (e) => {
        const d =
          e instanceof ApiError && e.code === 'flavor_choice_required'
            ? FlavorDetectionSchema.safeParse(e.details)
            : null;
        if (d?.success) setFlavors(d.data);
      },
    });
  };
  const verb = (k: ShipRequest['kind']) =>
    k === 'pipeline'
      ? t('promote.ship.runPipeline', { branch: run.target })
      : t('promote.ship.build', { branch: run.target });

  return (
    <section className="pm-ship" aria-label={t('promote.ship.label')}>
      <ol className="pm-ship-rail">
        <Station done label={t('promote.ship.opened', { iid: run.mr?.iid ?? '' })} />
        <Station
          done={merged}
          live={merge.isPending}
          label={
            merged ? t('promote.ship.merged', { target: run.target }) : t('promote.ship.toMerge')
          }
        />
        <Station
          done={shipped.length > 0}
          live={ship.isPending}
          label={shipped.length > 0 ? t('promote.ship.started') : t('promote.ship.toShip')}
        />
      </ol>

      {!merged && (
        <div className="flex flex-wrap items-center gap-3">
          {asking ? (
            <span role="group" className="flex flex-wrap items-center gap-2 text-sm">
              <span className="max-w-[60ch]">
                {t('promote.ship.mergeConfirm', { iid: run.mr?.iid ?? '', target: run.target })}
              </span>
              <Button
                size="sm"
                disabled={merge.isPending}
                onClick={() => {
                  setAsking(false);
                  merge.mutate();
                }}
              >
                <GitMerge className="size-3.5" />
                {t('promote.ship.mergeYes')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>
                {t('promote.ship.keep')}
              </Button>
            </span>
          ) : (
            <Button disabled={merge.isPending} onClick={() => setAsking(true)}>
              {merge.isPending ? (
                <Spinner className="size-3.5" />
              ) : (
                <GitMerge className="size-3.5" />
              )}
              {t('promote.ship.merge', { target: run.target })}
            </Button>
          )}
          <span className="text-xs text-muted-foreground">{t('promote.ship.mergeNote')}</span>
        </div>
      )}
      {merge.isError && (
        <Alert variant="destructive">
          <AlertDescription>{describeError(merge.error)}</AlertDescription>
        </Alert>
      )}

      {merged && (
        <div className="grid gap-4">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="type-micro">{t('promote.ship.head')}</span>
            {head.isPending ? (
              <Spinner className="size-3.5" />
            ) : h ? (
              <>
                <span className="pb-label">
                  {h.branch} @ {h.sha.slice(0, 8)}
                </span>
                <span className="truncate text-muted-foreground">{h.title}</span>
                {!h.containsMerge && (
                  <span className="text-xs text-muted-foreground">{t('promote.ship.waiting')}</span>
                )}
              </>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              aria-label={t('promote.ship.readHead')}
              disabled={head.isFetching}
              onClick={() => void head.refetch()}
            >
              <RefreshCw
                className={cn('size-3.5', head.isFetching && 'motion-safe:animate-spin')}
              />
            </Button>
          </p>

          <div className="pm-ship-actions">
            {actions.map((k) => (
              <div key={k} className="grid justify-items-center gap-2">
                <CrystalTrigger
                  ready={ready}
                  busy={ship.isPending}
                  failed={ship.isError}
                  labels={[
                    k === 'pipeline'
                      ? t('promote.ship.pipelineLabel')
                      : t('promote.ship.buildLabel'),
                  ]}
                  action={verb(k)}
                  lockedHint={t('promote.ship.locked')}
                  onFire={() => go({ kind: k })}
                />
                <Button
                  variant="outline"
                  disabled={!ready || ship.isPending}
                  onClick={() => go({ kind: k })}
                >
                  {k === 'pipeline' ? (
                    <Play className="size-3.5" />
                  ) : (
                    <Hammer className="size-3.5" />
                  )}
                  {verb(k)}
                </Button>
              </div>
            ))}
          </div>

          {flavors && (
            <div role="group" className="flex flex-wrap items-center gap-2 text-sm">
              <span>{t('promote.ship.pickFlavor')}</span>
              {flavors.candidates.map((f) => (
                <Button
                  key={f}
                  size="sm"
                  variant="outline"
                  onClick={() => go({ kind: 'build', flavor: f })}
                >
                  {f}
                </Button>
              ))}
            </div>
          )}
          {ship.isError && !flavors && (
            <Alert variant="destructive">
              <AlertDescription>{describeError(ship.error)}</AlertDescription>
            </Alert>
          )}

          {shipped.length > 0 && (
            <ul className="grid gap-1.5 text-sm">
              {shipped.map((s) => (
                <li key={`${s.kind}-${s.id}`} className="flex flex-wrap items-center gap-2">
                  <Check className="size-3.5 text-success" aria-hidden />
                  {s.kind === 'pipeline' ? (
                    <Link
                      className="underline underline-offset-4"
                      to={`/pipelines/${encodeURIComponent(repo)}?pipeline=${s.id}`}
                    >
                      {t('promote.ship.pipelineAt', { id: s.id, sha: s.sha.slice(0, 8) })}
                    </Link>
                  ) : (
                    <Link className="underline underline-offset-4" to="/builds">
                      {t('promote.ship.buildAt', { sha: s.sha.slice(0, 8) })}
                    </Link>
                  )}
                  {!s.onHead && (
                    <span className="text-xs text-destructive">{t('promote.ship.notOnHead')}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

function Station({ done, live, label }: { done: boolean; live?: boolean; label: string }) {
  return (
    <li className="pm-ship-station" data-done={done} data-live={!!live}>
      <span className="pm-ship-dot" aria-hidden>
        {done && <Check className="size-3" />}
      </span>
      <span className="text-sm">{label}</span>
    </li>
  );
}
