import { useTranslation } from 'react-i18next';
import { ArrowRight, Bot } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  AGENT_EFFORTS,
  AGENT_LABELS,
  BULK_START_LIMIT,
  type AgentEffort,
  type GlobalConfigPublic,
} from '@relay/shared';
import { useAiCheckStore } from '@/components/AiCheck';
import { Button } from '@/components/ui/button';
import { NumberField } from '@/components/ui/number-field';
import { Select } from '@/components/ui/select';
import { useInstalledAgents } from '@/lib/agentPicker';
import { useAgentModels } from '@/lib/cockpitApi';
import { useSaveGlobal } from '@/lib/settingsApi';
import { AiEngineChain } from './AiEngineChain';
import { ApiProvidersBlock } from './ApiProvidersBlock';
import { AiTiersBlock } from './AiTiersBlock';
import { Segmented } from './aiTierParts';
import { HermesBlock } from './HermesBlock';
import { ModelPicker } from './ModelPicker';
import { ErrorAlert, SectionCard } from './SectionCard';

/**
 * Settings → AI engines, read top to bottom as the route a request takes: which engine answers, which agent and models
 * a coding session uses, then the model and effort per feature tier.
 */
export function AiCard({ settings }: { settings: GlobalConfigPublic }) {
  const { t } = useTranslation();
  const save = useSaveGlobal();
  const open = useAiCheckStore((s) => s.setOpen);
  const agents = useInstalledAgents([settings.agentPreference]);
  const hasHermes = !!useAgentModels().data?.hermes;
  const patchModels = (p: Partial<GlobalConfigPublic['agentModels']>) =>
    save.mutate({ patch: (s) => ({ ...s, agentModels: { ...s.agentModels, ...p } }) });

  return (
    <SectionCard
      id="ai"
      brand="ai"
      title={t('aiTiers.card.title')}
      description={t('settings.descriptions.ai')}
      action={
        <Button variant="outline" onClick={() => open(true)}>
          <Bot aria-hidden="true" />
          {t('aiTiers.card.checkConnection')}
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

      <Block title={t('aiTiers.block.title')} hint={t('aiTiers.block.hint')}>
        <AiTiersBlock settings={settings} />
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
