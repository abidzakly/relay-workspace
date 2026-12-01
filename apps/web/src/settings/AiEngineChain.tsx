import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Plug } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  ENGINE_LABELS,
  kindOf,
  resolveEngineOrder,
  type AiEngine,
  type AiEngineInfo,
} from '@relay/shared';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { cockpitKeys, useAgentModels, useAiEngines, useAiStatus } from '@/lib/cockpitApi';
import { UsageTileMeter } from '@/components/usage/UsageTileMeter';
import { useSaveGlobal } from '@/lib/settingsApi';
import { cn } from '@/lib/utils';

/** A CLI engine reads "Claude CLI"; an API keeps its own name. */
const tileName = (e: AiEngine) =>
  kindOf(e) ? `${ENGINE_LABELS[e].replace(/ Code$/, '')} CLI` : ENGINE_LABELS[e];

/**
 * Settings > AI > Engines. "Your engines": only the engines this install can use (a CLI installed and logged in, an
 * API key set), in the order AI actions try them; each can be switched off and moved. "Relay can also use": the
 * supported engines that are not set up yet, with how to connect each one. A failing engine (for example a spent
 * usage limit) hands the request to the next one that is on.
 */
export function AiEngineChain() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const engines = useAiEngines();
  const status = useAiStatus();
  const save = useSaveGlobal();
  const now = status.data?.engine;
  const list = engines.data ?? [];
  const yours = list.filter((e) => e.available);
  const missing = list.filter((e) => !e.available);

  const saveChain = (order: AiEngine[], off: AiEngine[]) =>
    save.mutate(
      { patch: (s) => ({ ...s, aiChain: { order, off } }) },
      { onSuccess: () => void qc.invalidateQueries({ queryKey: cockpitKeys.ai }) },
    );
  const offOf = (l: readonly AiEngineInfo[]) => l.filter((e) => !e.on).map((e) => e.engine);
  const move = (engine: AiEngine, by: -1 | 1) => {
    // Moves among the engines shown; the hidden ones keep their place after them.
    const shown = yours.map((e) => e.engine);
    const i = shown.indexOf(engine);
    const j = i + by;
    if (i < 0 || j < 0 || j >= shown.length) return;
    [shown[i], shown[j]] = [shown[j]!, shown[i]!];
    saveChain(
      resolveEngineOrder({ order: [...shown, ...missing.map((e) => e.engine)] }),
      offOf(list),
    );
  };
  const toggle = (engine: AiEngine, on: boolean) =>
    saveChain(
      list.map((e) => e.engine),
      list.filter((e) => (e.engine === engine ? !on : !e.on)).map((e) => e.engine),
    );
  const onCount = yours.filter((e) => e.on).length;

  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <h4 className="text-sm font-medium">{t('settings.aiEngines.yours')}</h4>
        {engines.isPending ? (
          <p className="text-xs text-muted-foreground">{t('settings.aiEngines.checking')}</p>
        ) : yours.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('settings.aiEngines.noneYet')}</p>
        ) : (
          <ol className="grid gap-2">
            {yours.map((e, i) => {
              const active = now === e.engine;
              return (
                <li
                  key={e.engine}
                  aria-current={active ? 'true' : undefined}
                  className={cn(
                    'flex flex-wrap items-center gap-3 rounded-surface border px-4 py-2.5 transition-colors',
                    active
                      ? 'border-[color-mix(in_oklch,var(--brand)_45%,transparent)] bg-[color-mix(in_oklch,var(--brand)_8%,var(--card))]'
                      : 'border-hairline',
                    !e.on && 'opacity-60',
                  )}
                >
                  <span className="w-5 font-mono text-micro text-muted-foreground tabular-nums">
                    {i + 1}
                  </span>
                  <span className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium">
                    <span
                      aria-hidden
                      className={cn(
                        'size-2 shrink-0 rounded-full',
                        active ? 'bg-success' : 'border border-muted-foreground/50',
                      )}
                    />
                    {tileName(e.engine)}
                    <span className="font-mono text-micro font-normal tracking-[0.06em] text-muted-foreground uppercase">
                      {active
                        ? t('settings.aiEngines.answeringNow')
                        : e.on
                          ? null
                          : t('settings.aiEngines.switchedOff')}
                    </span>
                  </span>
                  <UsageTileMeter engine={e.engine} name={tileName(e.engine)} />
                  <span className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('settings.aiEngines.moveUp', { name: tileName(e.engine) })}
                      disabled={i === 0 || save.isPending}
                      onClick={() => move(e.engine, -1)}
                    >
                      <ArrowUp className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('settings.aiEngines.moveDown', { name: tileName(e.engine) })}
                      disabled={i === yours.length - 1 || save.isPending}
                      onClick={() => move(e.engine, 1)}
                    >
                      <ArrowDown className="size-4" />
                    </Button>
                    <Switch
                      aria-label={t('settings.aiEngines.toggle', { name: tileName(e.engine) })}
                      checked={e.on}
                      // The last engine that is on stays on: switching it off would turn AI off unnoticed.
                      disabled={save.isPending || (e.on && onCount === 1)}
                      onCheckedChange={(on) => toggle(e.engine, on)}
                    />
                  </span>
                </li>
              );
            })}
          </ol>
        )}
        <p className="text-xs text-muted-foreground">
          {status.data?.engine === 'none'
            ? t('settings.aiEngines.noneAvailable')
            : t('settings.aiEngines.topToBottom')}{' '}
          <PlanLine />
        </p>
      </div>
      {missing.length > 0 && (
        <div className="grid gap-2">
          <h4 className="text-sm font-medium">{t('settings.aiEngines.alsoUse')}</h4>
          <p className="text-xs text-muted-foreground">{t('settings.aiEngines.alsoUseHint')}</p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {missing.map((e) => (
              <li
                key={e.engine}
                className="grid gap-1 rounded-surface border border-dashed border-hairline px-4 py-2.5"
              >
                <span className="flex items-center gap-2 text-sm font-medium">
                  <Plug aria-hidden className="size-3.5 text-muted-foreground" />
                  {tileName(e.engine)}
                </span>
                <span className="text-xs text-muted-foreground">
                  {t(`settings.aiEngines.connect.${e.engine}` as const)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

const TIER_NAME: Record<string, string> = {
  pro: 'Pro',
  max: 'Max',
  team: 'Team',
  enterprise: 'Enterprise',
  free: 'Free',
};
const tierName = (t: string) => TIER_NAME[t.toLowerCase()] ?? t;

/** The local logins' plans, which decide the models offered. */
function PlanLine() {
  const { t } = useTranslation();
  const q = useAgentModels();
  const c = q.data;
  if (!c || q.isPlaceholderData) return null;
  const parts = [
    c.accounts.claude?.tier
      ? `Claude ${tierName(c.accounts.claude.tier)}`
      : c.accounts.claude?.authMethod
        ? t('settings.aiEngines.apiKeyPlan', { agent: 'Claude' })
        : null,
    c.accounts.cursor?.tier ? `Cursor ${tierName(c.accounts.cursor.tier)}` : null,
  ].filter(Boolean);
  return (
    <>
      {parts.length > 0
        ? t('settings.aiEngines.plans', { plans: parts.join(' · ') })
        : t('settings.aiEngines.noPlans')}{' '}
      {c.source === 'live'
        ? t('settings.aiEngines.cursorLive')
        : t('settings.aiEngines.cursorBuiltin')}{' '}
      {(c.antigravity ?? []).length > 0
        ? t('settings.aiEngines.antigravityLive')
        : t('settings.aiEngines.antigravityMissing')}
    </>
  );
}
