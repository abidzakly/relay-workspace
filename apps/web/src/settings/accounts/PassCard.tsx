import { motion } from 'motion/react';
import { KeyRound, LogIn, MoreHorizontal, Power, RefreshCw, Trash2, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AGENT_LABELS, type UsageWindow } from '@relay/shared';
import {
  AgentSeal,
  shortDuration,
  HUE_FILL,
  HUE_INK,
  RestRing,
  useClock,
} from '@/components/agent/agentLook';
import { BatonMark } from '@/components/agent/BatonMark';
import type { AccountRow } from '@/components/agent/useAccountBoard';
import { useWindowLabel, leftPct, toneVar } from '@/components/usage/usageView';
import { useConfirm } from '@/components/ui/confirm-dialog';
import {
  useActivateAccount,
  useClearLimit,
  usePatchAccount,
  useRefreshIdentity,
  useRemoveAccount,
} from '@/lib/accountsApi';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';

/**
 * One pass: who it is (seal, label, email, plan), whether it answers now (the baton, an "on duty" stamp), how full its
 * plan is (a meter per window), or when a resting one is back (a draining ring and a live countdown, the hatching
 * fading as the reset nears). Its menu signs it in again, lifts a rest early, switches it off or removes it.
 */
export function PassCard({
  row,
  now,
  index,
  onSignIn,
}: {
  row: AccountRow;
  now: number;
  index: number;
  onSignIn: (row: AccountRow) => void;
}) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const activate = useActivateAccount();
  const clear = useClearLimit();
  const patch = usePatchAccount();
  const remove = useRemoveAccount();
  const identity = useRefreshIdentity();
  const { confirm, confirmDialog } = useConfirm();
  const windowLabel = useWindowLabel();
  const clock = useClock();
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [menu]);

  const resting = row.restUntil !== null;
  const signedOut = row.runtime.state === 'signed_out';
  const state = row.disabled ? 'off' : resting ? 'limited' : signedOut ? 'signed_out' : 'ready';
  const rest =
    resting && row.restFrom
      ? Math.min(1, Math.max(0, (row.restUntil! - now) / (row.restUntil! - row.restFrom)))
      : 0;
  const windows: UsageWindow[] = row.usage?.probe.windows ?? [];
  const source = row.usage?.source ?? row.runtime.limitSource ?? null;

  return (
    <motion.article
      layout
      initial={reduced ? false : { opacity: 0, y: 10, rotate: -0.6 }}
      animate={{ opacity: 1, y: 0, rotate: 0 }}
      transition={{ ...SPRING.settle, delay: reduced ? 0 : index * 0.05 }}
      data-active={row.active}
      data-state={state}
      data-off={row.disabled ? 'true' : undefined}
      className="acct-pass flex min-h-[13.5rem] w-full flex-col p-4 pl-5"
      style={
        {
          '--pass-fill': HUE_FILL[row.hue],
          '--pass-ink': HUE_INK[row.hue],
          '--rest': rest,
        } as React.CSSProperties
      }
      aria-label={t('accounts.pass.aria', { agent: AGENT_LABELS[row.kind], label: row.label })}
    >
      <header className="flex items-start gap-3">
        {resting ? (
          <RestRing from={row.restFrom!} until={row.restUntil!} now={now} size={46}>
            <AgentSeal kind={row.kind} hue={row.hue} />
          </RestRing>
        ) : (
          <AgentSeal kind={row.kind} hue={row.hue} size="lg" />
        )}
        <div className="min-w-0 flex-1 pr-4">
          <h4
            className="flex items-center gap-1.5 truncate text-base leading-6 font-semibold"
            style={{ color: HUE_INK[row.hue] }}
          >
            <span className="truncate">{row.label}</span>
            {row.active && !row.disabled && (
              <motion.span
                layoutId={`baton-${row.kind}`}
                transition={SPRING.settle}
                className="inline-grid"
              >
                <BatonMark live className="size-4" title={t('accounts.holdsBaton')} />
              </motion.span>
            )}
          </h4>
          <p className="truncate text-xs text-muted-foreground" title={row.email}>
            {row.email ??
              (row.method === 'default'
                ? t('accounts.method.default')
                : row.method === 'apiKey'
                  ? t('accounts.method.apiKey')
                  : t('accounts.method.login'))}
          </p>
        </div>
      </header>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {row.disabled ? (
          <span className="acct-stamp acct-stamp-out">{t('accounts.stamp.off')}</span>
        ) : resting ? (
          <span className="acct-stamp acct-stamp-rest acct-stamp-press">
            {t('accounts.stamp.resting')}
          </span>
        ) : signedOut ? (
          <span className="acct-stamp acct-stamp-out">{t('accounts.stamp.signedOut')}</span>
        ) : row.active ? (
          <span className="acct-stamp acct-stamp-duty acct-stamp-press">
            {t('accounts.stamp.onDuty')}
          </span>
        ) : (
          <span className="acct-stamp acct-stamp-out">{t('accounts.stamp.standby')}</span>
        )}
        {row.plan && (
          <span className="rounded-full bg-background/70 px-2 py-0.5 text-2xs font-medium tracking-wide uppercase ring-1 ring-hairline">
            {row.plan}
          </span>
        )}
      </div>

      <div className="mt-3 flex-1">
        {resting ? (
          <div className="grid gap-0.5">
            <p className="text-[1.65rem] leading-none font-semibold tracking-[-0.03em] tabular-nums text-warning">
              {shortDuration(Math.max(0, row.restUntil! - now))}
            </p>
            <p className="text-xs text-muted-foreground">
              {t('accounts.pass.untilBack', { clock: clock(row.restUntil!, now) })}
              {source && (
                <span className="opacity-70"> · {t(`accounts.source.${source}` as const)}</span>
              )}
            </p>
          </div>
        ) : windows.length > 0 ? (
          <ul className="grid gap-2">
            {windows.slice(0, 3).map((w) => (
              <li key={w.id} className="grid gap-1">
                <div className="flex items-baseline justify-between gap-2 text-2xs">
                  <span className="text-muted-foreground">{windowLabel(w.id)}</span>
                  <span className="tabular-nums" style={{ color: toneVar(w.usedPct) }}>
                    {t('accounts.leftPct', { pct: leftPct(w) })}
                    {w.resetsAt && (
                      <span className="text-muted-foreground">
                        {' '}
                        · {clock(Date.parse(w.resetsAt), now)}
                      </span>
                    )}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-foreground/10">
                  <div
                    className="h-full rounded-full motion-safe:transition-[width] motion-safe:duration-700"
                    style={{ width: `${leftPct(w)}%`, background: toneVar(w.usedPct) }}
                  />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">
            {signedOut
              ? t('accounts.pass.signInFirst')
              : row.usage?.probe.reason === 'api_key'
                ? t('accounts.pass.noUsageKey')
                : t('accounts.pass.noUsage')}
          </p>
        )}
      </div>

      <footer className="mt-3 flex items-center gap-1.5">
        {signedOut && row.method === 'login' ? (
          <button
            type="button"
            onClick={() => onSignIn(row)}
            className="tactile inline-flex h-7 items-center gap-1.5 rounded-full bg-foreground px-3 text-xs font-medium text-background"
          >
            <LogIn className="size-3.5" aria-hidden />
            {t('accounts.pass.signIn')}
          </button>
        ) : !row.active && !row.disabled ? (
          <button
            type="button"
            disabled={activate.isPending}
            onClick={() => activate.mutate(row.id)}
            className="tactile inline-flex h-7 items-center gap-1.5 rounded-full border bg-background/70 px-3 text-xs font-medium hover:bg-accent"
          >
            <BatonMark className="size-3.5" />
            {t('accounts.pass.handBaton')}
          </button>
        ) : (
          <span className="text-2xs text-muted-foreground">
            {row.runtime.lastUsedAt
              ? t('accounts.pass.lastUsed', { clock: clock(row.runtime.lastUsedAt, now) })
              : ' '}
          </span>
        )}
        <div ref={menuRef} className="relative ml-auto">
          <button
            type="button"
            aria-label={t('accounts.pass.more', { label: row.label })}
            aria-expanded={menu}
            onClick={() => setMenu((v) => !v)}
            className="grid size-7 place-items-center rounded-full text-muted-foreground hover:bg-background/70 hover:text-foreground"
          >
            <MoreHorizontal className="size-4" aria-hidden />
          </button>
          {menu && (
            <div className="absolute right-0 bottom-full z-30 mb-1 w-52 overflow-hidden rounded-surface border bg-popover p-1 shadow-float">
              {resting && (
                <MenuItem
                  icon={<Zap className="size-3.5" />}
                  label={t('accounts.pass.tryNow')}
                  onClick={() => {
                    clear.mutate(row.id);
                    setMenu(false);
                  }}
                />
              )}
              {row.method === 'login' && (
                <MenuItem
                  icon={<LogIn className="size-3.5" />}
                  label={t('accounts.pass.signInAgain')}
                  onClick={() => {
                    onSignIn(row);
                    setMenu(false);
                  }}
                />
              )}
              {row.method === 'apiKey' && (
                <MenuItem
                  icon={<KeyRound className="size-3.5" />}
                  label={t('accounts.pass.replaceKey')}
                  onClick={() => {
                    onSignIn(row);
                    setMenu(false);
                  }}
                />
              )}
              <MenuItem
                icon={<RefreshCw className="size-3.5" />}
                label={t('accounts.pass.checkWho')}
                onClick={() => {
                  identity.mutate(row.id);
                  setMenu(false);
                }}
              />
              {row.method !== 'default' && (
                <MenuItem
                  icon={<Power className="size-3.5" />}
                  label={row.disabled ? t('accounts.pass.switchOn') : t('accounts.pass.switchOff')}
                  onClick={() => {
                    patch.mutate({ id: row.id, disabled: !row.disabled });
                    setMenu(false);
                  }}
                />
              )}
              {row.method !== 'default' && (
                <MenuItem
                  danger
                  icon={<Trash2 className="size-3.5" />}
                  label={t('accounts.pass.remove')}
                  onClick={async () => {
                    setMenu(false);
                    const ok = await confirm({
                      title: t('accounts.pass.removeTitle', { label: row.label }),
                      description: t('accounts.pass.removeBody'),
                      confirmLabel: t('accounts.pass.remove'),
                      destructive: true,
                    });
                    if (ok) remove.mutate(row.id);
                  }}
                />
              )}
            </div>
          )}
        </div>
      </footer>
      {confirmDialog}
    </motion.article>
  );
}

function MenuItem({
  icon,
  label,
  onClick,
  danger,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2 rounded-control px-2.5 py-1.5 text-left text-sm hover:bg-accent',
        danger && 'text-destructive',
      )}
    >
      <span aria-hidden className="inline-grid opacity-80">
        {icon}
      </span>
      {label}
    </button>
  );
}
