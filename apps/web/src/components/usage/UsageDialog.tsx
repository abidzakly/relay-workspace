import { ExternalLink, RefreshCw, Snowflake, Stethoscope } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import {
  ENGINE_LABELS,
  formatDuration,
  usagePeak,
  type EngineUsage,
  type UsageWindow,
} from '@relay/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Spinner } from '@/components/loading';
import { describeError } from '@/lib/api';
import { useAiStatus, useAiUsage, useRefreshAiUsage } from '@/lib/cockpitApi';
import { useNow } from '@/lib/useNow';
import { cn } from '@/lib/utils';
import { useAiCheckStore } from '@/components/AiCheck';
import { aheadOfPace, leftPct, ResetIn, UsageBar, UsageDial, useWindowLabel } from './usageView';

/** One usage dialog for the whole app; the sidebar AI button and the Settings > AI meters open it. */
export const useUsageStore = create<{ open: boolean; setOpen: (v: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));

/** The window closest to its limit leads. */
export const tightest = (u: EngineUsage): UsageWindow | null => {
  const peak = usagePeak(u.windows);
  return peak === null ? null : (u.windows.find((w) => w.usedPct === peak) ?? null);
};

const label = (u: EngineUsage) => ENGINE_LABELS[u.engine].replace(/ Code$/, '');
const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function UsageDialog() {
  const open = useUsageStore((s) => s.open);
  const setOpen = useUsageStore((s) => s.setOpen);
  const openCheck = useAiCheckStore((s) => s.setOpen);
  const { t } = useTranslation();
  const usage = useAiUsage(open);
  const refresh = useRefreshAiUsage();
  const now = useNow(open ? 15_000 : 60_000);
  const answering = useAiStatus().data?.engine;
  const rows = usage.data?.engines ?? [];
  const withData = rows.filter((r) => r.state === 'ok' && r.windows.length > 0);
  const without = rows.filter((r) => !(r.state === 'ok' && r.windows.length > 0));
  const fetchedAt = usage.data ? Date.parse(usage.data.fetchedAt) : null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-2xl gap-6">
        <DialogHeader>
          <DialogTitle>{t('usage.title')}</DialogTitle>
          <DialogDescription>{t('usage.description')}</DialogDescription>
        </DialogHeader>

        {usage.isPending ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Spinner className="size-4" aria-hidden="true" />
            {t('usage.loading')}
          </p>
        ) : usage.isError ? (
          <p className="text-sm text-destructive" role="alert">
            {t('usage.loadError', { error: describeError(usage.error) })}
          </p>
        ) : null}

        {withData.length > 0 ? (
          <ul className="grid divide-y divide-hairline">
            {withData.map((u) => (
              <EngineSection key={u.engine} u={u} now={now} answering={answering === u.engine} />
            ))}
          </ul>
        ) : null}

        {without.length > 0 ? (
          <section className="grid gap-2" aria-labelledby="usage-nodata">
            <h3 id="usage-nodata" className="text-sm font-medium">
              {t('usage.noDataTitle')}
            </h3>
            <ul className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              {without.map((u) => (
                <li key={u.engine} className="grid content-start gap-0.5 text-xs">
                  <span className="flex items-center gap-2 text-sm font-medium">
                    {label(u)}
                    {u.coolingUntil ? (
                      <Snowflake aria-hidden className="size-3.5 text-warning" />
                    ) : null}
                  </span>
                  <span className="text-muted-foreground">
                    {u.reason ? t(`usage.reason.${u.reason}` as const) : null}
                  </span>
                  {u.coolingUntil ? <Cooling until={u.coolingUntil} /> : null}
                  {u.link ? (
                    <a
                      href={u.link}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex w-fit items-center gap-1 text-foreground underline decoration-foreground/30 underline-offset-[3px] hover:decoration-foreground"
                    >
                      {t('usage.openVendor')}
                      <ExternalLink aria-hidden className="size-3" />
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4">
          <span className="type-micro text-muted-foreground tabular-nums" aria-live="polite">
            {fetchedAt === null
              ? null
              : now - fetchedAt < 60_000
                ? t('usage.updatedJustNow')
                : t('usage.updatedAgo', { time: formatDuration(now - fetchedAt) })}
          </span>
          <span className="flex gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setOpen(false);
                openCheck(true);
              }}
            >
              <Stethoscope aria-hidden="true" />
              {t('usage.testEngines')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => refresh.mutate()}
              disabled={refresh.isPending}
            >
              <RefreshCw
                aria-hidden="true"
                className={cn(refresh.isPending && 'motion-safe:animate-spin')}
              />
              {t('usage.refresh')}
            </Button>
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EngineSection({ u, now, answering }: { u: EngineUsage; now: number; answering: boolean }) {
  const { t } = useTranslation();
  const windowLabel = useWindowLabel();
  const lead = tightest(u)!;
  const others = u.windows.filter((w) => w !== lead);
  const ahead = aheadOfPace(lead, now);
  return (
    <li className="grid gap-4 py-5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-lg leading-none font-semibold tracking-[-0.02em]">{label(u)}</h3>
        {u.plan ? (
          <span className="text-sm text-muted-foreground">
            {t('usage.plan', { plan: titleCase(u.plan) })}
          </span>
        ) : null}
        <span
          className={cn(
            'type-micro tracking-[0.06em] uppercase',
            answering ? 'text-success' : 'text-muted-foreground',
          )}
        >
          {answering ? t('usage.answering') : u.active ? t('usage.inUse') : t('usage.notInUse')}
        </span>
      </div>
      <div className="grid items-center gap-6 sm:grid-cols-[auto_minmax(0,1fr)]">
        <div className="grid justify-items-center gap-1.5">
          <UsageDial
            window={lead}
            now={now}
            label={t('usage.meterLabel', {
              engine: label(u),
              window: windowLabel(lead.id),
              pct: leftPct(lead),
            })}
          />
          <span className="text-sm font-medium">{windowLabel(lead.id)}</span>
          <ResetIn at={lead.resetsAt} now={now} className="type-micro text-muted-foreground" />
        </div>
        <div className="grid gap-4">
          {others.length > 0 ? (
            <ul className="grid gap-3.5">
              {others.map((w) => (
                <li key={w.id} className="grid gap-1.5">
                  <div className="flex items-baseline justify-between gap-3 text-xs">
                    <span className="font-medium">{windowLabel(w.id)}</span>
                    <span className="tabular-nums">{t('usage.left', { pct: leftPct(w) })}</span>
                  </div>
                  <UsageBar
                    window={w}
                    now={now}
                    label={t('usage.meterLabel', {
                      engine: label(u),
                      window: windowLabel(w.id),
                      pct: leftPct(w),
                    })}
                  />
                  <ResetIn at={w.resetsAt} now={now} className="type-micro text-muted-foreground" />
                </li>
              ))}
            </ul>
          ) : null}
          <div className="grid gap-1">
            <p className={cn('text-sm', ahead ? 'text-warning' : 'text-muted-foreground')}>
              {ahead ? t('usage.pace.ahead') : t('usage.pace.within')}
            </p>
            <p className="flex items-center gap-1.5 type-micro text-muted-foreground">
              <span aria-hidden className="h-3 w-px bg-foreground/55" />
              {t('usage.pace.marker')}
            </p>
          </div>
          {u.coolingUntil ? <Cooling until={u.coolingUntil} /> : null}
          {u.source === 'codex_sessions' && u.asOf ? (
            <p className="type-micro text-muted-foreground">
              {t('usage.readAgo', {
                time: formatDuration(now - Date.parse(u.asOf)),
                engine: label(u),
              })}
            </p>
          ) : null}
        </div>
      </div>
    </li>
  );
}

function Cooling({ until }: { until: string }) {
  const { t, i18n } = useTranslation();
  return (
    <p className="flex items-start gap-1.5 text-xs text-warning">
      <Snowflake aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      {t('usage.cooling', {
        time: new Date(until).toLocaleTimeString(i18n.language, {
          hour: '2-digit',
          minute: '2-digit',
        }),
      })}
    </p>
  );
}
