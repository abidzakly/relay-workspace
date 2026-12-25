import { useTranslation } from 'react-i18next';
import { LoadStage, rise, Skeleton, SkeletonLines } from '@/components/loading';
import { useMrLoadSteps } from './steps';

function ThreadRow({ i, w }: { i: number; w: number }) {
  return (
    <div className="ld-rise flex gap-3 rounded-surface border border-hairline p-4" style={rise(i)}>
      <Skeleton className="size-8 shrink-0 rounded-full" />
      <div className="grid flex-1 gap-2">
        <Skeleton className="h-3 w-1/3" />
        <Skeleton className="h-3" style={{ width: `${w}%` }} />
        <Skeleton className="h-3" style={{ width: `${w - 22}%` }} />
      </div>
    </div>
  );
}

/**
 * The drawer's body while the MR is read: the same shape as the overview (description, threads) and, on desktop, the
 * checks rail, so the real content lands where the eye already is.
 */
export function DetailSkeleton() {
  const { t } = useTranslation();
  const steps = useMrLoadSteps();
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={t('mrDetail.loading')}
      className="flex min-h-0 min-w-0 flex-1"
    >
      <div className="grid min-w-0 flex-1 content-start gap-4 overflow-hidden p-4 sm:p-6">
        <div className="ld-rise" style={rise(0)}>
          <LoadStage steps={steps} />
        </div>
        <div
          className="ld-rise grid gap-3 rounded-surface border border-hairline p-4"
          style={rise(1)}
        >
          <Skeleton className="h-4 w-40" />
          <SkeletonLines count={4} />
        </div>
        <div className="ld-rise flex items-center justify-between" style={rise(2)}>
          <Skeleton className="h-3.5 w-28" />
          <Skeleton className="h-6 w-24 rounded-full" />
        </div>
        <ThreadRow i={3} w={86} />
        <ThreadRow i={4} w={72} />
        <ThreadRow i={5} w={64} />
      </div>
      <aside
        aria-hidden
        className="hidden w-80 shrink-0 border-l border-hairline bg-muted/25 p-5 lg:grid lg:content-start lg:gap-4"
      >
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="ld-rise grid gap-2" style={rise(i + 1)}>
            <Skeleton className="h-3 w-24" />
            <div className="flex items-center gap-2">
              <Skeleton className="size-5 shrink-0 rounded-full" />
              <Skeleton className="h-3 flex-1" />
            </div>
          </div>
        ))}
        <Skeleton className="ld-rise mt-2 h-10 w-full rounded-lg" style={rise(5)} />
      </aside>
    </div>
  );
}
