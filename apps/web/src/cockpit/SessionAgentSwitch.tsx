import { motion } from 'motion/react';
import { ChevronDown } from 'lucide-react';
import { createContext, useContext, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AGENT_LABELS, type AgentKind, type ConversationEvent } from '@relay/shared';
import { AgentSwitch } from '@/components/agent/AgentSwitch';
import { AgentSeal, Countdown, useNow } from '@/components/agent/agentLook';
import { useAgentAccounts, useSwitchSession } from '@/lib/accountsApi';
import { SPRING } from '@/lib/motion/presets';
import { useReducedMotion } from '@/workspace/useMedia';
import { Stamp } from '@/components/Stamp';

/**
 * Switching a running agent session to another account or agent, and the marks the switch leaves in the transcript:
 * a limit line ("Work hit its limit", with the choice in Ask mode) and the handoff ("Handed to Codex · Main", the
 * baton stroke drawn between them, and what was passed along).
 */

/** The session the transcript belongs to, for the marks' buttons. */
export const SessionIdContext = createContext<string | null>(null);

export function SessionAgentSwitch({
  sessionId,
  kind,
  accountId,
  working,
}: {
  sessionId: string;
  kind: AgentKind;
  accountId: string | undefined;
  working: boolean;
}) {
  const { t } = useTranslation();
  const sw = useSwitchSession();
  return (
    <AgentSwitch
      value={{ kind, accountId }}
      allowAuto={false}
      align="end"
      hint={working ? t('accounts.switch.afterTurn') : t('accounts.switch.now')}
      onChange={(p) => {
        if (!p || (p.kind === kind && (p.accountId ?? accountId) === accountId)) return;
        sw.mutate({
          sessionId,
          kind: p.kind,
          accountId: p.accountId,
          when: working ? 'after_turn' : 'now',
        });
      }}
    />
  );
}

type LimitEvent = Extract<ConversationEvent, { k: 'limit' }>;
type HandoffEvent = Extract<ConversationEvent, { k: 'handoff' }>;

function useHue(id: string | undefined) {
  const accounts = useAgentAccounts().data?.accounts;
  return (id && accounts?.find((a) => a.id === id)?.hue) || 'stone';
}

const refName = (r: { kind: AgentKind; label: string }) => `${AGENT_LABELS[r.kind]} · ${r.label}`;

export function LimitMarker({ e }: { e: LimitEvent }) {
  const { t } = useTranslation();
  const sessionId = useContext(SessionIdContext);
  const sw = useSwitchSession();
  const now = useNow(!!e.resetsAt && e.resetsAt > Date.now());
  const hue = useHue(e.from.id);
  const [done, setDone] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-surface border border-warning/30 bg-warning/5 px-3 py-2 text-sm">
      <AgentSeal kind={e.from.kind} hue={hue} size="sm" />
      <span>{t('accounts.conversation.limitHit', { who: refName(e.from) })}</span>
      {e.resetsAt && (
        <span className="text-xs text-warning">
          <Countdown until={e.resetsAt} now={now} />
        </span>
      )}
      <Stamp at={e.at} />
      {e.mode === 'ask' && e.next && sessionId && !done && (
        <span className="ml-auto flex gap-1.5">
          <button
            type="button"
            className="rounded-full bg-foreground px-3 py-1 text-xs font-medium text-background hover:opacity-90"
            onClick={() => {
              setDone(true);
              sw.mutate({ sessionId, kind: e.next!.kind, accountId: e.next!.id, when: 'now' });
            }}
          >
            {t('accounts.conversation.askSwitch', { who: refName(e.next) })}
          </button>
          <button
            type="button"
            className="rounded-full border px-3 py-1 text-xs hover:bg-accent"
            onClick={() => setDone(true)}
          >
            {t('accounts.conversation.askWait')}
          </button>
        </span>
      )}
    </div>
  );
}

export function HandoffMarker({ e }: { e: HandoffEvent }) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const fromHue = useHue(e.from.id);
  const toHue = useHue(e.to.id);
  const [open, setOpen] = useState(false);
  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING.settle}
      className="grid justify-items-center gap-1.5 py-2 text-center"
    >
      <div className="flex items-center gap-2">
        <span className="opacity-60">
          <AgentSeal kind={e.from.kind} hue={fromHue} />
        </span>
        <svg
          viewBox="0 0 80 20"
          className="acct-handoff-stroke h-5 w-20 text-muted-foreground"
          aria-hidden
        >
          <path pathLength={1} d="M2 14 C 22 2, 50 2, 70 12" />
          <path pathLength={1} d="M64 6 L 72 12 L 63 16" />
        </svg>
        <AgentSeal kind={e.to.kind} hue={toHue} />
      </div>
      <p className="text-sm">
        <span className="text-muted-foreground">{t('accounts.conversation.handedTo')} </span>
        <span className="type-accent text-lg">{refName(e.to)}</span>
      </p>
      <p className="text-2xs text-muted-foreground">
        {e.resumed ? t('accounts.conversation.resumed') : t('accounts.conversation.briefed')}
        {e.at != null && ' · '}
        <Stamp at={e.at} />
      </p>
      {e.brief && (
        <div className="w-full max-w-xl text-left">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="mx-auto flex items-center gap-1 text-2xs text-muted-foreground hover:text-foreground"
          >
            {open ? t('accounts.conversation.hideBrief') : t('accounts.conversation.showBrief')}
            <ChevronDown
              className={`size-3 transition-transform ${open ? 'rotate-180' : ''}`}
              aria-hidden
            />
          </button>
          {open && (
            <pre className="mt-1.5 max-h-60 overflow-auto rounded-control border border-hairline bg-muted/40 p-3 text-2xs whitespace-pre-wrap">
              {e.brief}
            </pre>
          )}
        </div>
      )}
    </motion.div>
  );
}
