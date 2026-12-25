import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, Undo2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { create } from 'zustand';
import { AGENT_LABELS, type AgentAccountView, type AgentKind, type AppEvent } from '@relay/shared';
import { useActivateAccount, useAgentAccounts } from '@/lib/accountsApi';
import { SPRING } from '@/lib/motion/presets';
import { getEventStream } from '@/lib/sse';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';
import { AgentSeal, Countdown, useNow } from './agentLook';
import { BatonMark } from './BatonMark';

/**
 * The baton notices, bottom corner: an account ran out and the next one took over (with Undo), every account of an
 * agent rests and the next agent answers, a resting account is back, or (`autoSwitch: 'ask'`) a question: switch to
 * the next pass, or wait for the reset. Each stays until dismissed, or 16 s without the pointer on it (a question
 * stays until answered).
 */

type Switched = Extract<AppEvent, { type: 'ai.account.switched' }>;
type Ask = Extract<AppEvent, { type: 'ai.account.ask' }>;
type Notice = (Switched | Ask) & { key: string };

const useNotices = create<{
  items: Notice[];
  push: (n: Switched | Ask) => void;
  dismiss: (key: string) => void;
}>((set) => ({
  items: [],
  push: (n) =>
    set((s) => {
      const key = `${n.type}:${n.kind}:${'from' in n ? n.from : ''}:${'to' in n ? n.to : ''}:${n.at}`;
      if (s.items.some((x) => x.key === key)) return s;
      return { items: [...s.items, { ...n, key }].slice(-3) };
    }),
  dismiss: (key) => set((s) => ({ items: s.items.filter((x) => x.key !== key) })),
}));

export function AccountSwitchAlert() {
  const items = useNotices((s) => s.items);
  const push = useNotices((s) => s.push);
  useEffect(
    () =>
      getEventStream().subscribe((e) => {
        if (e.type === 'ai.account.ask') push(e);
        // A manual switch made in this page needs no notice; a limit, a recovery or another tab's switch does.
        if (e.type === 'ai.account.switched' && e.reason !== 'manual') push(e);
      }),
    [push],
  );
  return (
    <div
      className="pointer-events-none fixed right-[calc(0.75rem+var(--agent-bubble-right,0px))] bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+var(--agent-bubble-bottom,0px))] z-50 flex w-[min(24rem,calc(100vw-1.5rem))] flex-col items-stretch gap-2"
      aria-live="polite"
    >
      <AnimatePresence initial={false}>
        {items.map((n) => (
          <NoticeCard key={n.key} n={n} />
        ))}
      </AnimatePresence>
    </div>
  );
}

const LIFETIME_MS = 16_000;

function NoticeCard({ n }: { n: Notice }) {
  const { t } = useTranslation();
  const dismiss = useNotices((s) => s.dismiss);
  const reduced = useReducedMotion();
  const [hover, setHover] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const accounts = useAgentAccounts().data?.accounts ?? [];
  const activate = useActivateAccount();
  const now = useNow(true);
  const isAsk = n.type === 'ai.account.ask';

  useEffect(() => {
    if (hover || isAsk) return;
    timer.current = window.setTimeout(() => dismiss(n.key), LIFETIME_MS);
    return () => window.clearTimeout(timer.current);
  }, [hover, isAsk, dismiss, n.key]);

  const acct = (id: string | null | undefined): AgentAccountView | undefined =>
    id ? accounts.find((a) => a.id === id) : undefined;
  const name = (kind: AgentKind, id: string | null | undefined) => {
    const a = acct(id);
    return a ? `${AGENT_LABELS[kind]} · ${a.label}` : AGENT_LABELS[kind];
  };
  const from = acct(n.from);
  const resetsAt = n.resetsAt;
  const tone = n.type === 'ai.account.switched' && n.reason === 'recovered' ? 'success' : 'warning';

  let title: React.ReactNode;
  let body: React.ReactNode;
  let actions: React.ReactNode = null;
  if (n.type === 'ai.account.ask') {
    const next = accounts.find(
      (a) => a.kind === n.kind && a.id !== n.from && a.runtime.state === 'ready' && !a.disabled,
    );
    title = t('accounts.notice.askTitle', { who: name(n.kind, n.from) });
    body = t('accounts.notice.askBody');
    actions = (
      <>
        {next && (
          <button
            type="button"
            className="rounded-full bg-foreground px-3 py-1 text-xs font-medium text-background hover:opacity-90"
            onClick={() => {
              activate.mutate(next.id);
              dismiss(n.key);
            }}
          >
            {t('accounts.notice.useNext', { label: next.label })}
          </button>
        )}
        <button
          type="button"
          className="rounded-full border px-3 py-1 text-xs hover:bg-accent"
          onClick={() => dismiss(n.key)}
        >
          {t('accounts.notice.wait')}
        </button>
      </>
    );
  } else if (n.reason === 'recovered') {
    title = t('accounts.notice.backTitle', { who: name(n.kind, n.to) });
    body = n.from !== n.to ? t('accounts.notice.backBaton') : t('accounts.notice.backReady');
  } else if (n.to === null) {
    title = t('accounts.notice.agentTitle', { kind: AGENT_LABELS[n.kind] });
    body = (
      <Trans
        i18nKey="accounts.notice.agentBody"
        values={{ next: n.toKind ? AGENT_LABELS[n.toKind] : '—' }}
        components={{ b: <span className="text-foreground" /> }}
      />
    );
  } else {
    title = t('accounts.notice.switchTitle', { who: name(n.kind, n.from) });
    body = (
      <Trans
        i18nKey="accounts.notice.switchBody"
        values={{ to: name(n.kind, n.to) }}
        components={{ b: <span className="text-foreground" /> }}
      />
    );
    actions = n.from ? (
      <button
        type="button"
        className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs hover:bg-accent"
        onClick={() => {
          activate.mutate(n.from!);
          dismiss(n.key);
        }}
      >
        <Undo2 className="size-3" aria-hidden />
        {t('accounts.notice.undo')}
      </button>
    ) : null;
  }

  const toAcct = n.type === 'ai.account.switched' ? acct(n.to) : undefined;
  return (
    <motion.section
      layout
      role={isAsk ? 'alertdialog' : 'status'}
      aria-label={typeof title === 'string' ? title : undefined}
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 24, scale: 0.94, filter: 'blur(6px)' }}
      animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, x: 40, scale: 0.96, filter: 'blur(4px)' }}
      transition={SPRING.settle}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      className="glass pointer-events-auto relative isolate overflow-hidden rounded-[22px] p-4 text-foreground [--glass-blur:var(--glass-blur-strong)]"
    >
      <div
        aria-hidden
        className={cn(
          'absolute -top-16 -left-16 -z-10 size-44 rounded-full blur-3xl',
          tone === 'success' ? 'bg-success/25' : 'bg-warning/25',
        )}
      />
      <div className="flex items-start gap-3">
        <span
          className={cn(
            'grid size-9 shrink-0 place-items-center rounded-full ring-1',
            tone === 'success'
              ? 'bg-success/15 text-success ring-success/30'
              : 'bg-warning/15 text-warning ring-warning/30',
          )}
        >
          <BatonMark live className="size-4.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm leading-5 font-medium">{title}</p>
          {body && <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{body}</p>}
          {n.type === 'ai.account.switched' && n.reason !== 'recovered' && (
            <div className="mt-2 flex items-center gap-1.5 text-2xs">
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-muted-foreground line-through decoration-warning/70">
                {from && (
                  <AgentSeal kind={n.kind} hue={from.hue} size="sm" className="no-underline" />
                )}
                {from?.label ?? AGENT_LABELS[n.kind]}
              </span>
              <ArrowRight className="size-3 text-muted-foreground" aria-hidden />
              <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-warning">
                {toAcct ? (
                  <>
                    <AgentSeal kind={n.kind} hue={toAcct.hue} size="sm" />
                    {toAcct.label}
                  </>
                ) : n.toKind ? (
                  AGENT_LABELS[n.toKind]
                ) : (
                  '—'
                )}
              </span>
            </div>
          )}
          {resetsAt && n.type !== 'ai.account.switched' ? (
            <p className="mt-1.5 text-2xs text-warning">
              <Countdown until={resetsAt} now={now} />
            </p>
          ) : resetsAt && n.type === 'ai.account.switched' && n.reason !== 'recovered' ? (
            <p className="mt-1.5 text-2xs text-muted-foreground">
              {from?.label ?? AGENT_LABELS[n.kind]} ·{' '}
              <Countdown until={resetsAt} now={now} className="text-warning" />
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {actions}
            <Link
              to="/settings#ai-accounts"
              onClick={() => dismiss(n.key)}
              className="text-xs font-medium text-foreground underline-offset-4 hover:underline"
            >
              {t('accounts.notice.seePasses')}
            </Link>
          </div>
        </div>
        <button
          type="button"
          onClick={() => dismiss(n.key)}
          aria-label={t('accounts.notice.dismiss')}
          className="-mt-1 -mr-1 grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
      {!reduced && !isAsk && (
        <motion.div
          aria-hidden
          className={cn(
            'absolute inset-x-0 bottom-0 h-0.5 origin-left',
            tone === 'success' ? 'bg-success/50' : 'bg-warning/50',
          )}
          initial={{ scaleX: 1 }}
          animate={{ scaleX: hover ? 1 : 0 }}
          transition={hover ? { duration: 0.2 } : { duration: LIFETIME_MS / 1000, ease: 'linear' }}
        />
      )}
    </motion.section>
  );
}
