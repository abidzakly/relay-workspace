import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AI_FEATURE_TIERS,
  AI_TEMPLATES,
  HEAVY_SUGGESTED,
  featureTierOf,
  type AiEngine,
  type AiFeatureTier,
  type AiTemplate,
  type AiTierPref,
  type GlobalConfigPublic,
} from '@relay/shared';
import { AiInfo } from '@/components/AiInfo';
import { Button } from '@/components/ui/button';
import { AiFeatureOverrides } from './AiFeatureOverrides';
import {
  FeatureChips,
  Segmented,
  TierPrefControls,
  featuresByTier,
  useTierActions,
  useTierEngines,
} from './aiTierParts';
import { AI_TIER_LAYOUTS, useAiTierView } from './aiTierLayout';
import { ErrorAlert } from './SectionCard';

/** What every layout gets: the same data and the same save actions, drawn three ways. */
interface LayoutProps {
  settings: GlobalConfigPublic;
  engines: AiEngine[];
  byTier: Record<AiFeatureTier, AiTemplate[]>;
  disabled: boolean;
  onMove: (feature: AiTemplate, tier: AiFeatureTier) => void;
  onPref: (tier: AiFeatureTier, engine: AiEngine, pref: AiTierPref) => void;
}

/**
 * Settings > AI engines > Feature tiers: every AI feature sits in Light, Medium or Heavy, and each tier has a model
 * and effort per agent. Cards, Matrix and Tabs show the same settings; the layout is kept in this browser.
 */
export function AiTiersBlock({ settings }: { settings: GlobalConfigPublic }) {
  const { t } = useTranslation();
  const { layout, setLayout } = useAiTierView();
  const { engines, loading } = useTierEngines();
  const actions = useTierActions();
  const byTier = featuresByTier(settings.aiTiers);
  const props: LayoutProps = {
    settings,
    engines,
    byTier,
    disabled: actions.pending,
    onMove: (feature, tier) => actions.moveFeatures([feature], tier),
    onPref: actions.setPref,
  };
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          label={t('aiTiers.layout.label')}
          value={layout}
          options={AI_TIER_LAYOUTS.map((value) => ({
            value,
            label: t(`aiTiers.layout.${value}`),
          }))}
          onChange={setLayout}
        />
        <p className="text-xs text-muted-foreground">{t('aiTiers.layout.stored')}</p>
      </div>
      <HeavySuggestion
        settings={settings}
        disabled={actions.pending}
        onMove={(features) => actions.moveFeatures(features, 'heavy')}
      />
      {!loading && engines.length === 0 && (
        <p className="text-xs text-muted-foreground">{t('aiTiers.noEngines')}</p>
      )}
      {layout === 'cards' && <TierCards {...props} />}
      {layout === 'matrix' && <TierMatrix {...props} />}
      {layout === 'tabs' && <TierTabs {...props} />}
      <ErrorAlert error={actions.error} />
      <AiFeatureOverrides settings={settings} />
    </div>
  );
}

/** Suggests features for Heavy, each with why, until they are all there or the note is hidden. */
function HeavySuggestion({
  settings,
  disabled,
  onMove,
}: {
  settings: GlobalConfigPublic;
  disabled: boolean;
  onMove: (features: readonly AiTemplate[]) => void;
}) {
  const { t } = useTranslation();
  const { suggestHidden, hideSuggest } = useAiTierView();
  const left = HEAVY_SUGGESTED.filter((f) => featureTierOf(settings.aiTiers, f) !== 'heavy');
  if (suggestHidden || left.length === 0) return null;
  return (
    <section
      aria-labelledby="heavy-suggest-title"
      className="grid gap-3 rounded-surface border border-dashed border-hairline p-4"
    >
      <div className="grid gap-0.5">
        <h4 id="heavy-suggest-title" className="text-sm font-medium">
          {t('aiTiers.suggest.title')}
        </h4>
        <p className="text-xs text-muted-foreground">{t('aiTiers.suggest.hint')}</p>
      </div>
      <ul className="grid gap-2">
        {left.map((f) => (
          <li key={f} className="flex flex-wrap items-start justify-between gap-2">
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="text-sm">{t(`aiTiers.feature.${f}.label`)}</span>
              <span className="text-xs text-muted-foreground">{t(`aiTiers.suggest.why.${f}`)}</span>
            </span>
            <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onMove([f])}>
              {t('aiTiers.suggest.move')}
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => onMove(left)}>
          {t('aiTiers.suggest.applyAll')}
        </Button>
        <Button size="sm" variant="ghost" onClick={hideSuggest}>
          {t('aiTiers.suggest.dismiss')}
        </Button>
      </div>
    </section>
  );
}

/** One engine's name, set off as a row label. */
function EngineName({ engine }: { engine: AiEngine }) {
  const { t } = useTranslation();
  return (
    <span className="pt-1.5 text-sm text-muted-foreground">{t(`aiTiers.engines.${engine}`)}</span>
  );
}

/** Layout 1: the three tiers stacked as cards, each with its features and a row per agent. */
function TierCards({ settings, engines, byTier, disabled, onMove, onPref }: LayoutProps) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-3">
      {AI_FEATURE_TIERS.map((tier) => (
        <section
          key={tier}
          aria-labelledby={`tier-card-${tier}`}
          className="grid gap-3 rounded-surface border border-hairline p-4"
        >
          <div className="grid gap-0.5">
            <h4 id={`tier-card-${tier}`} className="text-sm font-medium">
              {t(`aiTiers.tier.${tier}`)}
            </h4>
            <p className="text-xs text-muted-foreground">{t(`aiTiers.tierHint.${tier}`)}</p>
          </div>
          <FeatureChips tier={tier} features={byTier[tier]} disabled={disabled} onMove={onMove} />
          {engines.length > 0 && (
            <div className="grid gap-2 rule-row pt-3">
              {engines.map((engine) => (
                <div key={engine} className="grid items-start gap-2 sm:grid-cols-[9rem_1fr]">
                  <EngineName engine={engine} />
                  <TierPrefControls
                    tier={tier}
                    engine={engine}
                    pref={settings.aiTiers.prefs[tier]?.[engine] ?? {}}
                    disabled={disabled}
                    onChange={(p) => onPref(tier, engine, p)}
                  />
                </div>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

/** Layout 2: agents down, tiers across, then every feature with its tier as a segmented choice. */
function TierMatrix({ settings, engines, disabled, onMove, onPref }: LayoutProps) {
  const { t } = useTranslation();
  const tierOptions = AI_FEATURE_TIERS.map((value) => ({
    value,
    label: t(`aiTiers.tier.${value}`),
  }));
  return (
    <div className="grid gap-5">
      {engines.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] table-fixed border-collapse text-sm">
            <thead>
              <tr>
                <th
                  scope="col"
                  className="w-36 pb-2 text-left text-xs font-normal text-muted-foreground"
                >
                  {t('aiTiers.agent')}
                </th>
                {AI_FEATURE_TIERS.map((tier) => (
                  <th
                    key={tier}
                    scope="col"
                    title={t(`aiTiers.tierHint.${tier}`)}
                    className="pb-2 pl-2 text-left font-medium"
                  >
                    {t(`aiTiers.tier.${tier}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {engines.map((engine) => (
                <tr key={engine} className="rule-row align-top">
                  <th scope="row" className="py-2 text-left font-normal text-muted-foreground">
                    {t(`aiTiers.engines.${engine}`)}
                  </th>
                  {AI_FEATURE_TIERS.map((tier) => (
                    <td key={tier} className="py-2 pl-2">
                      <TierPrefControls
                        compact
                        tier={tier}
                        engine={engine}
                        pref={settings.aiTiers.prefs[tier]?.[engine] ?? {}}
                        disabled={disabled}
                        onChange={(p) => onPref(tier, engine, p)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="grid gap-1">
        <p className="font-mono text-micro tracking-[0.06em] text-muted-foreground uppercase">
          {t('aiTiers.features')}
        </p>
        <ul className="grid">
          {AI_TEMPLATES.map((f) => ({ f, tier: featureTierOf(settings.aiTiers, f) })).map(
            ({ f, tier }) => {
              const name = t(`aiTiers.feature.${f}.label`);
              return (
                <li
                  key={f}
                  className="flex flex-wrap items-center justify-between gap-2 rule-row py-1.5 first:border-0"
                >
                  <span className="grid min-w-0">
                    <span className="flex items-center gap-1 text-sm">
                      {name}
                      <AiInfo feature={f} />
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {t(`aiTiers.feature.${f}.hint`)}
                    </span>
                  </span>
                  <Segmented
                    label={t('aiTiers.moveTo', { name })}
                    value={tier}
                    options={tierOptions}
                    disabled={disabled}
                    onChange={(to) => onMove(f, to)}
                  />
                </li>
              );
            },
          )}
        </ul>
      </div>
    </div>
  );
}

/** Layout 3: one tier at a time, picked from a segmented control. */
function TierTabs({ settings, engines, byTier, disabled, onMove, onPref }: LayoutProps) {
  const { t } = useTranslation();
  const [tier, setTier] = useState<AiFeatureTier>('light');
  return (
    <div className="grid gap-3">
      <Segmented
        label={t('aiTiers.block.title')}
        value={tier}
        options={AI_FEATURE_TIERS.map((value) => ({
          value,
          label: `${t(`aiTiers.tier.${value}`)} · ${byTier[value].length}`,
        }))}
        onChange={setTier}
      />
      <div className="grid gap-3 rounded-surface border border-hairline p-4">
        <p className="text-xs text-muted-foreground">{t(`aiTiers.tierHint.${tier}`)}</p>
        <FeatureChips tier={tier} features={byTier[tier]} disabled={disabled} onMove={onMove} />
        {engines.length > 0 && (
          <div className="grid gap-2 rule-row pt-3">
            {engines.map((engine) => (
              <div key={engine} className="grid items-start gap-2 sm:grid-cols-[9rem_1fr]">
                <EngineName engine={engine} />
                <TierPrefControls
                  tier={tier}
                  engine={engine}
                  pref={settings.aiTiers.prefs[tier]?.[engine] ?? {}}
                  disabled={disabled}
                  onChange={(p) => onPref(tier, engine, p)}
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
