import { Gauge } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { AiEngine } from '@relay/shared';
import { useAiUsage } from '@/lib/cockpitApi';
import { useNow } from '@/lib/useNow';
import { tightest, useUsageStore } from './UsageDialog';
import { leftPct, UsageBar, useWindowLabel } from './usageView';

/**
 * Settings > AI engine tile: the engine's tightest window as a small fuel bar, opening the usage dialog. Nothing for
 * an engine without usage data (the dialog says why).
 */
export function UsageTileMeter({ engine, name }: { engine: AiEngine; name: string }) {
  const { t } = useTranslation();
  const usage = useAiUsage();
  const now = useNow();
  const windowLabel = useWindowLabel();
  const setOpen = useUsageStore((s) => s.setOpen);
  const row = usage.data?.engines.find((u) => u.engine === engine && u.state === 'ok');
  const lead = row ? tightest(row) : null;
  if (!lead) return null;
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      aria-label={t('usage.settingsLinkLabel', { engine: name })}
      title={t('usage.meterLabel', {
        engine: name,
        window: windowLabel(lead.id),
        pct: leftPct(lead),
      })}
      className="grid w-28 gap-1 rounded-md px-1.5 py-1 text-left tactile hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span className="flex items-center justify-between gap-2 type-micro text-muted-foreground">
        <span className="flex items-center gap-1">
          <Gauge aria-hidden className="size-3" />
          {t('usage.settingsLink')}
        </span>
        <span className="text-foreground tabular-nums">{leftPct(lead)}%</span>
      </span>
      <UsageBar window={lead} now={now} label={windowLabel(lead.id)} thin />
    </button>
  );
}
