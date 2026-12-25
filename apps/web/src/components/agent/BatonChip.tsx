import { useTranslation } from 'react-i18next';
import { isAgentKind, kindOf } from '@relay/shared';
import { useActivateAccount, useAgentAccounts } from '@/lib/accountsApi';
import { useAiStatus } from '@/lib/cockpitApi';
import { AgentSwitch } from './AgentSwitch';

/**
 * The baton holder in the sidebar: which pass of the engine answering now holds the baton, and a manual switch to any
 * other pass from anywhere in Relay. Shown only once an agent has more than one pass.
 */
export function BatonChip({ className }: { className?: string }) {
  const { t } = useTranslation();
  const engine = useAiStatus().data?.engine;
  const accounts = useAgentAccounts().data?.accounts;
  const activate = useActivateAccount();
  const kind = engine && engine !== 'none' ? kindOf(engine) : null;
  if (!accounts || !kind || !isAgentKind(kind)) return null;
  if (accounts.filter((a) => a.kind === kind).length < 2) return null;
  const holder = accounts.find((a) => a.kind === kind && a.active);
  return (
    <AgentSwitch
      className={className}
      value={{ kind, accountId: holder?.id }}
      allowAuto={false}
      kinds={[kind]}
      side="top"
      label={t('accounts.chip.label', { label: holder?.label ?? '' })}
      hint={t('accounts.chip.hint')}
      onChange={(p) => {
        if (p?.accountId && p.accountId !== holder?.id) activate.mutate(p.accountId);
      }}
    />
  );
}
