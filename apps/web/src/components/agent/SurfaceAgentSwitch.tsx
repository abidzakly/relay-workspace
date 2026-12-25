import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AGENT_LABELS, type AgentKind } from '@relay/shared';
import { useAgentPin, type AgentPick, type AgentSurface } from '@/lib/agentPin';
import { useAgentAccounts } from '@/lib/accountsApi';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';
import { AgentSwitch } from './AgentSwitch';

/**
 * `AgentSwitch` bound to one AI text box: the pick is kept per box in this browser and goes with that box's requests.
 * After a change mid-conversation a small note says who answers next, so the switch is visible where it happened.
 */
export function SurfaceAgentSwitch({
  surface,
  kinds,
  align,
  side,
  className,
  onChange,
}: {
  surface: AgentSurface;
  kinds?: readonly AgentKind[];
  align?: 'start' | 'end';
  side?: 'top' | 'bottom';
  className?: string;
  /** Also told of a pick (e.g. a dialog keeping its own agent state). */
  onChange?: (pick: AgentPick | null) => void;
}) {
  const { t } = useTranslation();
  const [pick, setPick] = useAgentPin(surface);
  const accounts = useAgentAccounts().data?.accounts;
  const reduced = useReducedMotion();
  const [note, setNote] = useState<string | null>(null);
  const change = (p: AgentPick | null) => {
    setPick(p);
    onChange?.(p);
    const acct = p?.accountId ? accounts?.find((a) => a.id === p.accountId) : undefined;
    setNote(
      p ? `${AGENT_LABELS[p.kind]}${acct ? ` · ${acct.label}` : ''}` : t('accounts.switch.auto'),
    );
    window.setTimeout(() => setNote(null), 3200);
  };
  return (
    <span className={cn('relative inline-flex items-center gap-2', className)}>
      <AgentSwitch
        value={pick}
        onChange={change}
        {...(kinds ? { kinds } : {})}
        {...(align ? { align } : {})}
        {...(side ? { side } : {})}
      />
      <AnimatePresence>
        {note && (
          <motion.span
            role="status"
            initial={reduced ? { opacity: 0 } : { opacity: 0, x: -6 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0 }}
            className="text-2xs whitespace-nowrap text-muted-foreground"
          >
            {t('accounts.switch.nextAnswer')}{' '}
            <span className="type-accent text-sm text-foreground">{note}</span>
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}
