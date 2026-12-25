import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import {
  AGENT_EFFORTS,
  AI_ENGINES,
  AI_TEMPLATES,
  ENGINE_CAPS,
  agentModelLabel,
  kindOf,
  type AgentEffort,
  type AiEngine,
  type AiModelChoice,
  type AiModelKey,
  type GlobalConfigPublic,
} from '@relay/shared';
import { AiInfo } from '@/components/AiInfo';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { useSaveGlobal } from '@/lib/settingsApi';
import { cn } from '@/lib/utils';
import { aiFeatureGroups } from './aiFeatures';
import { HermesModelPicker, useHermesEfforts } from './HermesModelPicker';
import { ModelPicker } from './ModelPicker';
import { ErrorAlert } from './SectionCard';

const GROUPS = aiFeatureGroups();

/** The agent whose models a choice picks from: the chosen CLI's, else Claude's (the automatic engine and the API). */
const agentOf = (engine: AiEngine | undefined) =>
  engine ? (kindOf(engine) ?? 'claude') : 'claude';

const isSet = (c: AiModelChoice | undefined): boolean => !!(c?.engine || c?.model || c?.effort);

/**
 * Settings > AI engines, under the tiers: a feature's own agent, model or effort, which wins over its tier. The old
 * "Default" row (from before tiers) shows only while it holds a choice, so it can be read and reset.
 */
export function AiFeatureOverrides({ settings }: { settings: GlobalConfigPublic }) {
  const { t } = useTranslation();
  const save = useSaveGlobal();
  const overrides = AI_TEMPLATES.filter((f) => isSet(settings.aiModels[f])).length;
  const [open, setOpen] = useState(false);
  const setChoice = (key: AiModelKey, next: AiModelChoice) =>
    save.mutate({
      patch: (s) => {
        const aiModels = { ...s.aiModels };
        if (isSet(next)) aiModels[key] = next;
        else delete aiModels[key];
        return { ...s, aiModels };
      },
    });
  const legacy = settings.aiModels.default;
  return (
    <section aria-labelledby="ai-overrides-title" className="grid gap-2 rule-row pt-4">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="group flex w-fit items-center gap-2 rounded-control text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <ChevronDown
          aria-hidden
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
            !open && '-rotate-90',
          )}
        />
        <span id="ai-overrides-title" className="text-sm font-medium">
          {t('aiTiers.advanced.title')}
        </span>
      </button>
      <p className="text-xs text-muted-foreground">
        {overrides
          ? t('aiTiers.advanced.hint', { count: overrides })
          : t('aiTiers.advanced.hintNone')}
      </p>
      {open && (
        <div className="grid gap-3">
          {isSet(legacy) && (
            <ul className="grid">
              <FeatureRow
                name={t('aiTiers.advanced.legacyLabel')}
                hint={t('aiTiers.advanced.legacyHint')}
                choice={legacy ?? {}}
                disabled={save.isPending}
                onChange={(next) => setChoice('default', next)}
              />
            </ul>
          )}
          {GROUPS.map((g) => (
            <div key={g.group} className="grid gap-1">
              <p className="font-mono text-micro tracking-[0.06em] text-muted-foreground uppercase">
                {t(`aiTiers.groups.${g.group}`)}
              </p>
              <ul className="grid">
                {g.features.map((f) => (
                  <FeatureRow
                    key={f}
                    info={<AiInfo feature={f} />}
                    name={t(`aiTiers.feature.${f}.label`)}
                    hint={t(`aiTiers.feature.${f}.hint`)}
                    choice={settings.aiModels[f] ?? {}}
                    disabled={save.isPending}
                    onChange={(next) => setChoice(f, next)}
                  />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      <ErrorAlert error={save.error} />
    </section>
  );
}

/** A feature's line: its name, a dotted leader, and its choice. Opens to the editor. */
function FeatureRow({
  name,
  hint,
  choice,
  disabled,
  onChange,
  info,
}: {
  name: string;
  hint: string;
  /** The "?" about the feature, beside the row's toggle (a button cannot hold it). */
  info?: ReactNode;
  choice: AiModelChoice;
  disabled: boolean;
  onChange: (next: AiModelChoice) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const parts = [
    choice.engine ? t(`aiTiers.engines.${choice.engine}`) : null,
    choice.model ? agentModelLabel(choice.model) : null,
    choice.effort ? t('aiTiers.advanced.effortSummary', { effort: choice.effort }) : null,
  ].filter(Boolean);
  const summary = parts.length ? parts.join(' · ') : null;
  return (
    <li className="rule-row first:border-0">
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="group flex w-full min-w-0 flex-1 items-baseline gap-2 rounded-control py-2 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ChevronDown
            aria-hidden
            className={cn(
              'size-3.5 shrink-0 self-center text-muted-foreground transition-transform motion-reduce:transition-none',
              !open && '-rotate-90',
            )}
          />
          <span className="grid min-w-0">
            <span className="text-sm">{name}</span>
            <span className="truncate text-xs text-muted-foreground">{hint}</span>
          </span>
          <span aria-hidden className="mx-1 min-w-6 flex-1 border-b border-dotted border-border" />
          <span
            className={cn(
              'shrink-0 text-xs',
              summary ? 'font-medium text-foreground' : 'text-muted-foreground',
            )}
          >
            {summary ?? t('aiTiers.advanced.usesTier')}
          </span>
        </button>
        {info}
      </div>
      {open && (
        <div className="grid gap-2 pb-3 pl-5.5">
          <ModelRow name={name} choice={choice} disabled={disabled} onChange={onChange} />
          {summary && (
            <Button
              size="sm"
              variant="ghost"
              className="w-fit"
              disabled={disabled}
              onClick={() => onChange({})}
            >
              {t('aiTiers.advanced.reset')}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

function ModelRow({
  name,
  choice,
  disabled,
  onChange,
}: {
  name: string;
  choice: AiModelChoice;
  disabled: boolean;
  onChange: (next: AiModelChoice) => void;
}) {
  const { t } = useTranslation();
  const clean = (c: AiModelChoice): AiModelChoice => ({
    ...(c.engine ? { engine: c.engine } : {}),
    ...(c.model ? { model: c.model } : {}),
    ...(c.effort && ENGINE_CAPS[agentOf(c.engine)].effort ? { effort: c.effort } : {}),
  });
  // With no agent chosen the model applies to the Claude engines (see AiService.run).
  const agent = agentOf(choice.engine);
  // Hermes lists the thinking levels each model takes; the others take every level.
  const hermesEfforts = useHermesEfforts(agent === 'hermes' ? choice.model : undefined);
  const modelLabel = t('aiTiers.advanced.modelOfFeature', { name });
  return (
    <div className="flex flex-wrap items-start gap-2">
      <Select
        aria-label={t('aiTiers.advanced.agentOf', { name })}
        className="w-44"
        value={choice.engine ?? ''}
        disabled={disabled}
        onChange={(e) => {
          const engine = (e.target.value || undefined) as AiEngine | undefined;
          // A model id belongs to one agent family: switching to another agent drops it.
          const keep = agentOf(engine) === agentOf(choice.engine);
          onChange(
            clean({
              ...choice,
              engine,
              model: keep ? choice.model : undefined,
              effort: keep ? choice.effort : undefined,
            }),
          );
        }}
      >
        <option value="">{t('aiTiers.advanced.automatic')}</option>
        {AI_ENGINES.map((e) => (
          <option key={e} value={e}>
            {t(`aiTiers.engines.${e}`)}
          </option>
        ))}
      </Select>
      {agent === 'hermes' ? (
        <HermesModelPicker
          label={modelLabel}
          value={choice.model}
          disabled={disabled}
          onChange={(model) => onChange(clean({ ...choice, model }))}
        />
      ) : (
        <ModelPicker
          key={agent}
          agent={agent}
          label={modelLabel}
          defaultLabel={
            agent === 'antigravity' || agent === 'codex'
              ? t('aiTiers.agentDefault')
              : t('aiTiers.builtInDefault')
          }
          value={choice.model}
          disabled={disabled}
          onChange={(model) => onChange(clean({ ...choice, model }))}
        />
      )}
      {ENGINE_CAPS[agent].effort && (
        <Select
          aria-label={t('aiTiers.advanced.effortOfFeature', { name })}
          className="w-32"
          value={choice.effort ?? ''}
          disabled={disabled}
          onChange={(e) =>
            onChange(
              clean({
                ...choice,
                effort: (e.target.value || undefined) as AgentEffort | undefined,
              }),
            )
          }
        >
          <option value="">{t('aiTiers.effortAuto')}</option>
          {AGENT_EFFORTS.filter((x) => !hermesEfforts || hermesEfforts.includes(x)).map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}
