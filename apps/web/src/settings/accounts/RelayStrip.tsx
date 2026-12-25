import { motion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { AGENT_KINDS, AGENT_LABELS, type AgentKind } from '@relay/shared';
import { AgentSeal, shortDuration } from '@/components/agent/agentLook';
import { BatonMark } from '@/components/agent/BatonMark';
import type { AccountRow } from '@/components/agent/useAccountBoard';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';

/**
 * The relay as it would run right now: every pass that can answer, in the order the baton would travel. The holder
 * of each agent first, its other passes next, then the next agent. Resting passes sit on the rail hatched, with the
 * time left; the baton rides on whoever answers first.
 */
export function RelayStrip({
  byKind,
  order,
  installed,
  now,
}: {
  byKind: Record<AgentKind, AccountRow[]>;
  /** Agents in the chain's order (Settings > AI engines). */
  order: readonly AgentKind[];
  installed: Set<AgentKind>;
  now: number;
}) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const kinds = [...order, ...AGENT_KINDS.filter((k) => !order.includes(k))].filter((k) =>
    installed.has(k),
  );
  const beads = kinds.flatMap((k) => {
    const rows = (byKind[k] ?? []).filter((r) => !r.disabled);
    const holder = rows.find((r) => r.active);
    return [...(holder ? [holder] : []), ...rows.filter((r) => r !== holder)];
  });
  const firstUp = beads.find((b) => !b.restUntil && b.runtime.state !== 'signed_out');
  if (beads.length === 0) return null;
  return (
    <div className="relative">
      <p className="mb-2 type-micro text-muted-foreground">{t('accounts.relay.title')}</p>
      <div className="relative overflow-x-auto pb-1">
        <ol className="relative flex min-w-max items-center gap-1.5 py-3">
          <span aria-hidden className="acct-rail" />
          {beads.map((b, i) => {
            const first = b === firstUp;
            const out = b.runtime.state === 'signed_out';
            const newAgent = i > 0 && beads[i - 1]!.kind !== b.kind;
            return (
              <motion.li
                key={b.id}
                initial={reduced ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ ...SPRING.settle, delay: reduced ? 0 : i * 0.04 }}
                className={cn('relative z-[1] flex items-center', newAgent && 'ml-4')}
              >
                <span
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full border bg-card py-1 pr-2.5 pl-1 text-xs shadow-rest',
                    b.restUntil && 'acct-bead-rest border-warning/40 text-muted-foreground',
                    out && 'border-dashed text-muted-foreground',
                    first && 'border-foreground/40 font-medium shadow-lift',
                  )}
                  title={`${AGENT_LABELS[b.kind]} · ${b.label}`}
                >
                  <AgentSeal kind={b.kind} hue={b.hue} size="sm" />
                  <span className="max-w-36 truncate">
                    {(i === 0 || newAgent) && (
                      <span className="text-muted-foreground">{AGENT_LABELS[b.kind]} · </span>
                    )}
                    {b.label}
                  </span>
                  {b.restUntil ? (
                    <span className="text-2xs text-warning tabular-nums">
                      {shortDuration(b.restUntil - now)}
                    </span>
                  ) : out ? (
                    <span className="text-2xs">{t('accounts.relay.out')}</span>
                  ) : null}
                </span>
                {first && (
                  <motion.span
                    layoutId="relay-baton"
                    transition={SPRING.settle}
                    className="absolute -top-3.5 left-1/2 -translate-x-1/2"
                  >
                    <BatonMark live className="size-4" title={t('accounts.relay.answersFirst')} />
                  </motion.span>
                )}
              </motion.li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
