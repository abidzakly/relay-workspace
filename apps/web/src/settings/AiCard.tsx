import { useTranslation } from 'react-i18next';
import { ArrowRight, Bot, ChevronDown } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import {
  AGENT_EFFORTS,
  AGENT_LABELS,
  AI_ENGINES,
  BULK_START_LIMIT,
  ENGINE_CAPS,
  agentModelLabel,
  kindOf,
  type AgentEffort,
  type AiEngine,
  type AiModelChoice,
  type AiModelKey,
  type GlobalConfigPublic,
} from '@relay/shared';
import { useAiCheckStore } from '@/components/AiCheck';
import { Button } from '@/components/ui/button';
import { NumberField } from '@/components/ui/number-field';
import { Select } from '@/components/ui/select';
import { useInstalledAgents } from '@/lib/agentPicker';
import { useAgentModels } from '@/lib/cockpitApi';
import { useSaveGlobal } from '@/lib/settingsApi';
import { cn } from '@/lib/utils';
import { AiEngineChain } from './AiEngineChain';
import { ApiProvidersBlock } from './ApiProvidersBlock';
import { aiFeatureGroups } from './aiFeatures';
import { HermesBlock } from './HermesBlock';
import { HermesModelPicker, useHermesEfforts } from './HermesModelPicker';
import { ModelPicker } from './ModelPicker';
import { ErrorAlert, SectionCard } from './SectionCard';

const GROUPS = aiFeatureGroups();

const ENGINE_NAME: Record<AiEngine, string> = {
  claude_cli: 'Claude CLI',
  anthropic_api: 'Anthropic API',
  cursor_cli: 'Cursor CLI',
  antigravity_cli: 'Antigravity CLI',
  codex_cli: 'Codex CLI',
  hermes_cli: 'Hermes Agent',
  zai_api: 'GLM (Z.ai)',
  deepseek_api: 'DeepSeek',
  compat_api: 'Custom API',
};

/** The agent whose models a choice picks from: the chosen CLI's, else Claude's (the automatic engine and the API). */
const agentOf = (engine: AiEngine | undefined) =>
  engine ? (kindOf(engine) ?? 'claude') : 'claude';

/** "Cursor CLI · Composer 2.5 Fast · high", or null when nothing is chosen. */
function choiceSummary(c: AiModelChoice): string | null {
  const parts = [
    c.engine ? ENGINE_NAME[c.engine] : null,
    c.model ? agentModelLabel(c.model) : null,
    c.effort ? `${c.effort} effort` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/**
 * Settings → AI engines, read top to bottom as the route a request takes: which engine answers, which agent and models
 * a coding session uses, then the features that go their own way.
 */
export function AiCard({ settings }: { settings: GlobalConfigPublic }) {
  const { t } = useTranslation();
  const save = useSaveGlobal();
  const open = useAiCheckStore((s) => s.setOpen);
  const agents = useInstalledAgents([settings.agentPreference]);
  const hasHermes = !!useAgentModels().data?.hermes;
  const patchModels = (p: Partial<GlobalConfigPublic['agentModels']>) =>
    save.mutate({ patch: (s) => ({ ...s, agentModels: { ...s.agentModels, ...p } }) });
  const setChoice = (key: AiModelKey, next: AiModelChoice) =>
    save.mutate({
      patch: (s) => {
        const aiModels = { ...s.aiModels };
        if (next.engine || next.model || next.effort) aiModels[key] = next;
        else delete aiModels[key];
        return { ...s, aiModels };
      },
    });
  const overrides = GROUPS.flatMap((g) => g.features).filter((f) =>
    choiceSummary(settings.aiModels[f.key] ?? {}),
  ).length;

  return (
    <SectionCard
      id="ai"
      brand="ai"
      title="AI engines"
      description={t('settings.descriptions.ai')}
      action={
        <Button variant="outline" onClick={() => open(true)}>
          <Bot aria-hidden="true" />
          Check connection
        </Button>
      }
    >
      <Block title={t('settings.aiEngines.blockTitle')} hint={t('settings.aiEngines.blockHint')}>
        <AiEngineChain />
      </Block>

      <Block title={t('settings.aiProviders.title')}>
        <ApiProvidersBlock settings={settings} />
      </Block>

      {hasHermes && (
        <Block title={t('settings.hermes.title')}>
          <HermesBlock />
        </Block>
      )}

      <Block title={t('settings.aiSessions.title')} hint={t('settings.aiSessions.hint')}>
        <Segmented
          label={t('settings.aiSessions.label')}
          value={settings.agentPreference}
          disabled={save.isPending}
          options={agents.map((value) => ({ value, label: AGENT_LABELS[value] }))}
          onChange={(agentPreference) => save.mutate({ patch: (s) => ({ ...s, agentPreference }) })}
        />
        {/* Only the chosen agent's models: the others do not run new sessions. */}
        {settings.agentPreference === 'claude' && (
          <div className="grid gap-3 rounded-surface border border-hairline p-4">
            <p className="text-xs text-muted-foreground">{t('settings.aiSessions.claudeHint')}</p>
            <div className="flex flex-wrap items-start gap-2">
              <ModelPicker
                agent="claude"
                label={t('settings.aiSessions.planModel')}
                value={settings.agentModels.planModel}
                disabled={save.isPending}
                onChange={(planModel) => planModel && patchModels({ planModel })}
              />
              <ArrowRight aria-hidden className="mt-2.5 size-4 shrink-0 text-muted-foreground" />
              <ModelPicker
                agent="claude"
                label={t('settings.aiSessions.execModel')}
                value={settings.agentModels.execModel}
                disabled={save.isPending}
                onChange={(execModel) => execModel && patchModels({ execModel })}
              />
              <Select
                aria-label={t('settings.aiSessions.execEffort')}
                className="w-28"
                value={settings.agentModels.execEffort}
                disabled={save.isPending}
                onChange={(e) => patchModels({ execEffort: e.target.value as AgentEffort })}
              >
                {AGENT_EFFORTS.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </Select>
            </div>
            <label className="flex flex-wrap items-center gap-3 text-sm">
              <span className="w-28 text-muted-foreground">
                {t('settings.aiSessions.onApproval')}
              </span>
              <Select
                aria-label={t('settings.aiSessions.onApprovalLabel')}
                className="max-w-56"
                value={settings.agentModels.execSwitch}
                disabled={save.isPending}
                onChange={(e) => patchModels({ execSwitch: e.target.value as 'ask' | 'auto' })}
              >
                <option value="ask">{t('settings.aiSessions.switchAsk')}</option>
                <option value="auto">{t('settings.aiSessions.switchAuto')}</option>
              </Select>
            </label>
            <label className="flex flex-wrap items-center gap-3 text-sm">
              <span className="w-28 text-muted-foreground">
                {t('settings.aiSessions.whilePlanning')}
              </span>
              <Select
                aria-label={t('settings.aiSessions.whilePlanningLabel')}
                className="max-w-56"
                value={settings.agentModels.planPermissions}
                disabled={save.isPending}
                onChange={(e) =>
                  patchModels({ planPermissions: e.target.value as 'ask' | 'allow' })
                }
              >
                <option value="ask">{t('settings.aiSessions.planAsk')}</option>
                <option value="allow">{t('settings.aiSessions.planAllow')}</option>
              </Select>
            </label>
            {settings.agentModels.planPermissions === 'allow' && (
              <p className="text-xs text-muted-foreground">
                {t('settings.aiSessions.planAllowHint')}
              </p>
            )}
          </div>
        )}
        {settings.agentPreference === 'cursor' && (
          <div className="grid gap-2 rounded-surface border border-hairline p-4">
            <p className="text-xs text-muted-foreground">{t('settings.aiSessions.cursorHint')}</p>
            <ModelPicker
              agent="cursor"
              label={t('settings.aiSessions.cursorModel')}
              value={settings.agentModels.cursorModel}
              disabled={save.isPending}
              onChange={(cursorModel) => cursorModel && patchModels({ cursorModel })}
            />
          </div>
        )}
        {(settings.agentPreference === 'codex' || settings.agentPreference === 'antigravity') &&
          (() => {
            const k = settings.agentPreference;
            const key = k === 'codex' ? 'codexModel' : 'antigravityModel';
            return (
              <div className="grid gap-2 rounded-surface border border-hairline p-4">
                <p className="text-xs text-muted-foreground">
                  {t(`settings.aiEngines.${key}Hint` as const)}
                </p>
                <ModelPicker
                  agent={k}
                  label={t(`settings.aiEngines.${key}` as const)}
                  defaultLabel={t('settings.aiEngines.agentDefault')}
                  value={settings.agentModels[key]}
                  disabled={save.isPending}
                  onChange={(model) =>
                    save.mutate({
                      patch: (s) => {
                        const { [key]: _old, ...rest } = s.agentModels;
                        return { ...s, agentModels: model ? { ...rest, [key]: model } : rest };
                      },
                    })
                  }
                />
              </div>
            );
          })()}
        <label className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-muted-foreground">{t('settings.aiSessions.bulkStartMax')}</span>
          <NumberField
            className="w-24"
            aria-label={t('settings.aiSessions.bulkStartMax')}
            aria-describedby="bulk-start-max-hint"
            min={1}
            max={BULK_START_LIMIT}
            step={1}
            precision={0}
            value={settings.bulkStartMax}
            disabled={save.isPending}
            onCommit={(bulkStartMax) => {
              if (bulkStartMax !== settings.bulkStartMax)
                save.mutate({ patch: (s) => ({ ...s, bulkStartMax }) });
            }}
          />
        </label>
        <p id="bulk-start-max-hint" className="text-xs text-muted-foreground">
          {t('settings.aiSessions.bulkStartMaxHint', { max: BULK_START_LIMIT })}
        </p>
      </Block>

      <Block
        title="Per feature"
        hint={
          overrides
            ? `${overrides === 1 ? '1 feature goes its' : `${overrides} features go their`} own way. Open a row to change it.`
            : 'Every feature uses the default. Open a row to give it its own agent or model.'
        }
      >
        <ul className="grid">
          <FeatureRow
            name="default"
            label="Default"
            hint="Every feature without its own choice"
            empty="Automatic · built-in model"
            choice={settings.aiModels.default ?? {}}
            disabled={save.isPending}
            onChange={(next) => setChoice('default', next)}
          />
        </ul>
        {GROUPS.map((g) => (
          <div key={g.name} className="grid gap-1">
            <p className="font-mono text-micro tracking-[0.06em] text-muted-foreground uppercase">
              {g.name}
            </p>
            <ul className="grid">
              {g.features.map((f) => (
                <FeatureRow
                  key={f.key}
                  name={f.key}
                  label={f.label}
                  hint={f.hint}
                  empty="uses default"
                  choice={settings.aiModels[f.key] ?? {}}
                  disabled={save.isPending}
                  onChange={(next) => setChoice(f.key, next)}
                />
              ))}
            </ul>
          </div>
        ))}
      </Block>
      <ErrorAlert error={save.error} />
    </SectionCard>
  );
}

/** One step of the route, ruled off from the one above. */
function Block({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="grid gap-3 rule-row pt-5 first:border-0 first:pt-0">
      <div className="grid gap-0.5">
        <h3 className="text-sm font-medium">{title}</h3>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function Segmented<T extends string>({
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
            'h-full rounded-[2px] px-3 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60',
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

/** A feature's line: its name, a dotted leader, and its choice. Opens to the editor. */
function FeatureRow({
  name,
  label,
  hint,
  empty,
  choice,
  disabled,
  onChange,
}: {
  name: AiModelKey;
  label: string;
  hint: string;
  empty: string;
  choice: AiModelChoice;
  disabled: boolean;
  onChange: (next: AiModelChoice) => void;
}) {
  const [open, setOpen] = useState(false);
  const summary = choiceSummary(choice);
  return (
    <li className="rule-row first:border-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="group flex w-full items-baseline gap-2 rounded-control py-2 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <ChevronDown
          aria-hidden
          className={cn(
            'size-3.5 shrink-0 self-center text-muted-foreground transition-transform motion-reduce:transition-none',
            !open && '-rotate-90',
          )}
        />
        <span className="grid min-w-0">
          <span className="text-sm">{label}</span>
          <span className="truncate text-xs text-muted-foreground">{hint}</span>
        </span>
        <span aria-hidden className="mx-1 min-w-6 flex-1 border-b border-dotted border-border" />
        <span
          className={cn(
            'shrink-0 text-xs',
            summary ? 'font-medium text-foreground' : 'text-muted-foreground',
          )}
        >
          {summary ?? empty}
        </span>
      </button>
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
              Reset to {name === 'default' ? 'automatic' : 'default'}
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
  name: AiModelKey;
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
  return (
    <div className="flex flex-wrap items-start gap-2">
      <Select
        aria-label={`${name} agent`}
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
        <option value="">{t('settings.aiEngines.automatic')}</option>
        {AI_ENGINES.map((e) => (
          <option key={e} value={e}>
            {ENGINE_NAME[e]}
          </option>
        ))}
      </Select>
      {agent === 'hermes' ? (
        <HermesModelPicker
          label={`${name} model`}
          value={choice.model}
          disabled={disabled}
          onChange={(model) => onChange(clean({ ...choice, model }))}
        />
      ) : (
        <ModelPicker
          key={agent}
          agent={agent}
          label={`${name} model`}
          defaultLabel={
            agent === 'antigravity' || agent === 'codex'
              ? t('settings.aiEngines.agentDefault')
              : t('settings.aiEngines.builtInDefault')
          }
          value={choice.model}
          disabled={disabled}
          onChange={(model) => onChange(clean({ ...choice, model }))}
        />
      )}
      {ENGINE_CAPS[agent].effort && (
        <Select
          aria-label={`${name} effort`}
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
          <option value="">Effort: auto</option>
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
