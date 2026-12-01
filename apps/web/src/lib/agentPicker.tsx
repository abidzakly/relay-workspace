import {
  AGENT_KINDS,
  AGENT_LABELS,
  AGENT_MODEL_CHOICES,
  engineOf,
  type AgentKind,
  type AgentModels,
} from '@relay/shared';
import { useTranslation } from 'react-i18next';
import { useAgentModels, useAiEngines } from './cockpitApi';
import { useSettings } from './settingsApi';

/** "Use the CLI's own default model" (Antigravity): sent as is, the host leaves `--model` out. */
export const AGENT_DEFAULT_MODEL = 'default';

/** The model a new session of `agent` starts on, from Settings > AI. */
export function agentDefaultModel(cfg: AgentModels | undefined, agent: AgentKind): string {
  switch (agent) {
    case 'claude':
      return cfg?.planModel ?? AGENT_MODEL_CHOICES.claude[0].id;
    case 'cursor':
      return cfg?.cursorModel ?? AGENT_MODEL_CHOICES.cursor[0].id;
    case 'codex':
      return cfg?.codexModel ?? AGENT_DEFAULT_MODEL;
    default:
      return cfg?.antigravityModel ?? AGENT_DEFAULT_MODEL;
  }
}

/**
 * The agents a session picker offers: the coding agents whose CLI is installed and logged in (Settings > AI shows how
 * to add the others). The preferred agent and the one picked stay listed even when the check has not answered yet.
 */
export function useInstalledAgents(
  keep: readonly (AgentKind | null | undefined)[] = [],
): AgentKind[] {
  const engines = useAiEngines().data;
  if (!engines) return [...AGENT_KINDS];
  const installed = AGENT_KINDS.filter(
    (k) => engines.some((e) => e.engine === engineOf(k) && e.available) || keep.includes(k),
  );
  return installed.length > 0 ? installed : ['claude'];
}

/** The agent and model of a session picker (Review, Fix, Make more changes), with what each list offers. */
export function useAgentPicker(agentPick: AgentKind | null, modelPick: string | null) {
  const settings = useSettings().data;
  const catalog = useAgentModels().data;
  const { t } = useTranslation();
  const agent = agentPick ?? settings?.agentPreference ?? 'claude';
  const cfg = settings?.agentModels;
  const models: { id: string; label: string }[] =
    agent === 'antigravity' || agent === 'codex'
      ? [
          { id: AGENT_DEFAULT_MODEL, label: t('cockpit.agentDefaultModel') },
          ...(catalog?.[agent] ?? []).map((f) => ({ id: f.defaultId, label: f.label })),
        ]
      : [...AGENT_MODEL_CHOICES[agent]];
  const fallback = agentDefaultModel(cfg, agent);
  const model = modelPick && models.some((m) => m.id === modelPick) ? modelPick : fallback;
  const agents = useInstalledAgents([agent, settings?.agentPreference]);
  return { agent, model, models, agents, cfg };
}

/**
 * `<option>`s for an agent `<Select>`. A plain function, not a component: `Select` reads its `<option>` children
 * directly, and the options of a component element would stay hidden inside it.
 */
export function agentOptions(agents: readonly AgentKind[]) {
  return agents.map((k) => (
    <option key={k} value={k}>
      {AGENT_LABELS[k]}
    </option>
  ));
}
