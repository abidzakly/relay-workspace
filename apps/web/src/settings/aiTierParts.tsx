import { useTranslation } from 'react-i18next';
import {
  AGENT_EFFORTS,
  AI_FEATURE_TIERS,
  AI_TEMPLATES,
  ENGINE_CAPS,
  featureTierOf,
  kindOf,
  type AgentEffort,
  type AgentKind,
  type AiEngine,
  type AiFeatureTier,
  type AiTemplate,
  type AiTierPref,
  type AiTiers,
  type GlobalConfigPublic,
} from '@relay/shared';
import { Select } from '@/components/ui/select';
import { useAiEngines } from '@/lib/cockpitApi';
import { useSaveGlobal } from '@/lib/settingsApi';
import { cn } from '@/lib/utils';
import { HermesModelPicker, useHermesEfforts } from './HermesModelPicker';
import { ModelPicker } from './ModelPicker';

/** The agent whose models an engine picks from. The Anthropic API takes Claude's; the other APIs, none here. */
export function modelAgentOf(engine: AiEngine): AgentKind | 'hermes' | null {
  if (engine === 'anthropic_api') return 'claude';
  return kindOf(engine);
}

/** Takes a thinking effort: every API, and the CLIs whose agent supports one (Cursor's is part of its model id). */
export function engineTakesEffort(engine: AiEngine): boolean {
  const kind = kindOf(engine);
  return kind ? ENGINE_CAPS[kind].effort : true;
}

/** Engines the tiers apply to: on and available, in the user's order. */
export function useTierEngines(): { engines: AiEngine[]; loading: boolean } {
  const q = useAiEngines();
  return {
    engines: (q.data ?? []).filter((e) => e.on && e.available).map((e) => e.engine),
    loading: q.isLoading,
  };
}

/** The features in each tier, in template order. */
export function featuresByTier(tiers: AiTiers): Record<AiFeatureTier, AiTemplate[]> {
  const out = Object.fromEntries(AI_FEATURE_TIERS.map((t) => [t, [] as AiTemplate[]])) as Record<
    AiFeatureTier,
    AiTemplate[]
  >;
  for (const f of AI_TEMPLATES) out[featureTierOf(tiers, f)].push(f);
  return out;
}

/** Saves tier changes; empty entries are dropped so the stored config stays small. */
export function useTierActions() {
  const save = useSaveGlobal();
  const patchTiers = (fn: (t: AiTiers) => AiTiers) =>
    save.mutate({ patch: (s: GlobalConfigPublic) => ({ ...s, aiTiers: fn(s.aiTiers) }) });
  return {
    pending: save.isPending,
    error: save.error,
    moveFeatures: (features: readonly AiTemplate[], tier: AiFeatureTier) =>
      patchTiers((t) => {
        const featureTier = { ...t.featureTier };
        for (const f of features) featureTier[f] = tier;
        return { ...t, featureTier };
      }),
    setPref: (tier: AiFeatureTier, engine: AiEngine, pref: AiTierPref) =>
      patchTiers((t) => {
        const row = { ...t.prefs[tier] };
        const clean: AiTierPref = {
          ...(pref.model ? { model: pref.model } : {}),
          ...(pref.effort && engineTakesEffort(engine) ? { effort: pref.effort } : {}),
        };
        if (clean.model || clean.effort) row[engine] = clean;
        else delete row[engine];
        const prefs = { ...t.prefs };
        if (Object.keys(row).length) prefs[tier] = row;
        else delete prefs[tier];
        return { ...t, prefs };
      }),
  };
}

/** The model and effort pickers for one tier and engine. `compact` fits a matrix cell. */
export function TierPrefControls({
  tier,
  engine,
  pref,
  disabled,
  compact,
  onChange,
}: {
  tier: AiFeatureTier;
  engine: AiEngine;
  pref: AiTierPref;
  disabled: boolean;
  compact?: boolean;
  onChange: (next: AiTierPref) => void;
}) {
  const { t } = useTranslation();
  const agent = modelAgentOf(engine);
  const hermesEfforts = useHermesEfforts(agent === 'hermes' ? pref.model : undefined);
  const names = { tier: t(`aiTiers.tier.${tier}`), agent: t(`aiTiers.engines.${engine}`) };
  const modelLabel = t('aiTiers.modelOf', names);
  const widths = compact ? 'w-full' : 'w-56';
  return (
    <div className={cn(compact ? 'grid min-w-0 gap-1.5' : 'flex flex-wrap items-start gap-2')}>
      {agent === 'hermes' ? (
        <HermesModelPicker
          label={modelLabel}
          {...(compact ? { className: 'w-full' } : {})}
          value={pref.model}
          disabled={disabled}
          onChange={(model) => onChange({ ...pref, model })}
        />
      ) : agent ? (
        <ModelPicker
          key={agent}
          agent={agent}
          label={modelLabel}
          className={widths}
          defaultLabel={
            engine === 'anthropic_api'
              ? t('aiTiers.sameAsClaude')
              : agent === 'antigravity' || agent === 'codex'
                ? t('aiTiers.agentDefault')
                : t('aiTiers.builtInDefault')
          }
          value={pref.model}
          disabled={disabled}
          onChange={(model) => onChange({ ...pref, model })}
        />
      ) : (
        <p className="py-1.5 text-xs text-muted-foreground">{t('aiTiers.apiModel')}</p>
      )}
      {engineTakesEffort(engine) ? (
        <Select
          aria-label={t('aiTiers.effortOf', names)}
          className={compact ? 'w-full' : 'w-36'}
          value={pref.effort ?? ''}
          disabled={disabled}
          onChange={(e) =>
            onChange({ ...pref, effort: (e.target.value || undefined) as AgentEffort | undefined })
          }
        >
          <option value="">{t('aiTiers.effortAuto')}</option>
          {AGENT_EFFORTS.filter((x) => !hermesEfforts || hermesEfforts.includes(x)).map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </Select>
      ) : (
        !compact && (
          <p className="py-1.5 text-xs text-muted-foreground">{t('aiTiers.cursorEffort')}</p>
        )
      )}
    </div>
  );
}

/** A feature as a chip, with a small menu that moves it to another tier. */
export function FeatureChip({
  feature,
  tier,
  disabled,
  onMove,
}: {
  feature: AiTemplate;
  tier: AiFeatureTier;
  disabled: boolean;
  onMove: (tier: AiFeatureTier) => void;
}) {
  const { t } = useTranslation();
  const name = t(`aiTiers.feature.${feature}.label`);
  return (
    <li
      className="flex items-center gap-1 rounded-control border border-hairline py-0.5 pr-0.5 pl-2.5 text-xs"
      title={t(`aiTiers.feature.${feature}.hint`)}
    >
      <span>{name}</span>
      <Select
        aria-label={t('aiTiers.moveTo', { name })}
        className="h-6 w-auto text-xs"
        value={tier}
        disabled={disabled}
        onChange={(e) => onMove(e.target.value as AiFeatureTier)}
      >
        {AI_FEATURE_TIERS.map((x) => (
          <option key={x} value={x}>
            {t(`aiTiers.tier.${x}`)}
          </option>
        ))}
      </Select>
    </li>
  );
}

/** The chips of one tier, or a note when it holds none. */
export function FeatureChips({
  tier,
  features,
  disabled,
  onMove,
}: {
  tier: AiFeatureTier;
  features: readonly AiTemplate[];
  disabled: boolean;
  onMove: (feature: AiTemplate, tier: AiFeatureTier) => void;
}) {
  const { t } = useTranslation();
  if (features.length === 0)
    return <p className="text-xs text-muted-foreground">{t('aiTiers.noFeatures')}</p>;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={t('aiTiers.features')}>
      {features.map((f) => (
        <FeatureChip
          key={f}
          feature={f}
          tier={tier}
          disabled={disabled}
          onMove={(to) => onMove(f, to)}
        />
      ))}
    </ul>
  );
}

/** A row of mutually exclusive buttons (a radio group drawn as a segmented control). */
export function Segmented<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  disabled?: boolean;
  onChange: (v: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex h-8 w-fit items-center rounded-control border border-hairline p-0.5"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          disabled={disabled}
          onClick={() => value !== o.value && onChange(o.value)}
          className={cn(
            'h-full rounded-[2px] px-3 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60 motion-reduce:transition-none',
            value === o.value
              ? 'bg-primary text-primary-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
