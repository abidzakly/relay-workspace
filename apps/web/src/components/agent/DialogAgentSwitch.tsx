import type { AgentKind } from '@relay/shared';
import { useAgentPin, type AgentSurface } from '@/lib/agentPin';
import { AgentSwitch } from './AgentSwitch';

/**
 * The agent picker of a dialog that starts an agent session (revise, fix threads, thread actions): the dialog keeps its
 * own agent, and the account picked with it goes with the request through the surface's pin (`agentPin.ts`).
 */
export function DialogAgentSwitch({
  surface,
  value,
  onChange,
  kinds,
  label,
  align,
}: {
  surface: AgentSurface;
  value: AgentKind;
  onChange: (kind: AgentKind) => void;
  kinds?: readonly AgentKind[];
  label?: string;
  align?: 'start' | 'end';
}) {
  const [pin, setPin] = useAgentPin(surface);
  return (
    <AgentSwitch
      value={{ kind: value, accountId: pin?.kind === value ? pin.accountId : undefined }}
      allowAuto={false}
      size="md"
      {...(kinds ? { kinds } : {})}
      {...(label ? { label } : {})}
      {...(align ? { align } : {})}
      onChange={(p) => {
        if (!p) return;
        setPin({ kind: p.kind, accountId: p.accountId });
        if (p.kind !== value) onChange(p.kind);
      }}
    />
  );
}
