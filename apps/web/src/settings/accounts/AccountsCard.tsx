import { motion, Reorder } from 'motion/react';
import { GripVertical, Plus, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import {
  AGENT_KINDS,
  AGENT_LABELS,
  type AgentKind,
  type AutoSwitch,
  type GlobalConfigPublic,
} from '@relay/shared';
import { AgentGlyph, useNow } from '@/components/agent/agentLook';
import { useAccountBoard, type AccountRow } from '@/components/agent/useAccountBoard';
import { Switch } from '@/components/ui/switch';
import { useRefreshAccountUsage, useReorderAccounts, useSetPolicy } from '@/lib/accountsApi';
import { cn } from '@/lib/utils';
import { Segmented } from '../aiTierParts';
import { SectionCard } from '../SectionCard';
import { AddPassDialog } from './AddPassDialog';
import { PassCard } from './PassCard';
import { RecoveryTimeline } from './RecoveryTimeline';
import { RelayStrip } from './RelayStrip';

/**
 * Settings > Accounts & limits: every agent's passes (several subscriptions per agent), who holds the baton, how
 * full each plan is, when a resting pass is back, and what Relay does when one runs out (Auto / Ask / Off).
 */
export function AccountsCard({ settings }: { settings: GlobalConfigPublic }) {
  const { t } = useTranslation();
  const board = useAccountBoard(true);
  const anyResting = board.rows.some((r) => r.restUntil);
  const now = useNow(anyResting);
  const refresh = useRefreshAccountUsage();
  const [adding, setAdding] = useState<{ kind?: AgentKind; signIn?: AccountRow } | null>(null);
  const order = settings.aiChain.order
    .map((e) => AGENT_KINDS.find((k) => `${k}_cli` === e))
    .filter((k): k is AgentKind => !!k);
  const kinds = AGENT_KINDS.filter(
    (k) => board.installed.has(k) || (board.byKind[k]?.length ?? 0) > 1,
  );

  return (
    <SectionCard
      id="ai-accounts"
      brand="ai"
      title={t('accounts.title')}
      description={
        <Trans
          i18nKey="accounts.description"
          components={{ em: <span className="type-accent text-base" /> }}
        />
      }
      action={
        <button
          type="button"
          onClick={() => refresh.mutate()}
          disabled={refresh.isPending}
          className="inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs hover:bg-accent disabled:opacity-60"
        >
          <RefreshCw className={cn('size-3.5', refresh.isPending && 'animate-spin')} aria-hidden />
          {t('accounts.checkNow')}
        </button>
      }
    >
      {board.isLoading ? (
        <p className="text-sm text-muted-foreground">{t('accounts.loading')}</p>
      ) : board.error ? (
        <p className="text-sm text-destructive">{t('accounts.loadError')}</p>
      ) : (
        <div className="grid gap-8">
          <RelayStrip byKind={board.byKind} order={order} installed={board.installed} now={now} />
          <RecoveryTimeline rows={board.rows} now={now} />
          {kinds.map((k) => (
            <AgentShelf
              key={k}
              kind={k}
              rows={board.byKind[k] ?? []}
              autoSwitch={board.policies?.[k]?.autoSwitch ?? 'auto'}
              returnToFirst={board.policies?.[k]?.returnToFirst ?? true}
              now={now}
              onAdd={() => setAdding({ kind: k })}
              onSignIn={(row) => setAdding({ signIn: row })}
            />
          ))}
        </div>
      )}
      <AddPassDialog
        open={adding !== null}
        onOpenChange={(v) => !v && setAdding(null)}
        {...(adding?.kind ? { initialKind: adding.kind } : {})}
        signIn={adding?.signIn ?? null}
      />
    </SectionCard>
  );
}

function AgentShelf({
  kind,
  rows,
  autoSwitch,
  returnToFirst,
  now,
  onAdd,
  onSignIn,
}: {
  kind: AgentKind;
  rows: AccountRow[];
  autoSwitch: AutoSwitch;
  returnToFirst: boolean;
  now: number;
  onAdd: () => void;
  onSignIn: (row: AccountRow) => void;
}) {
  const { t } = useTranslation();
  const policy = useSetPolicy();
  const reorder = useReorderAccounts();
  const [ids, setIds] = useState<string[] | null>(null);
  const shown = ids
    ? ids.map((id) => rows.find((r) => r.id === id)).filter((r): r is AccountRow => !!r)
    : rows;

  return (
    <section aria-labelledby={`shelf-${kind}`} className="grid gap-3">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-full bg-muted">
            <AgentGlyph kind={kind} className="size-4.5" />
          </span>
          <div>
            <h3 id={`shelf-${kind}`} className="text-base font-semibold">
              {AGENT_LABELS[kind]}
            </h3>
            <p className="text-xs text-muted-foreground">
              {t('accounts.shelf.count', { count: rows.length })}
            </p>
          </div>
        </div>
        <div className="grid justify-items-end gap-1">
          <Segmented
            label={t('accounts.policy.label', { agent: AGENT_LABELS[kind] })}
            value={autoSwitch}
            disabled={policy.isPending}
            options={[
              { value: 'auto', label: t('accounts.policy.auto') },
              { value: 'ask', label: t('accounts.policy.ask') },
              { value: 'off', label: t('accounts.policy.off') },
            ]}
            onChange={(v) => policy.mutate({ kind, autoSwitch: v })}
          />
          <p className="max-w-80 text-right text-2xs text-muted-foreground">
            <Trans
              i18nKey={`accounts.policy.hint.${autoSwitch}`}
              values={{ agent: AGENT_LABELS[kind] }}
              components={{ em: <span className="type-accent text-xs text-foreground" /> }}
            />
          </p>
        </div>
      </header>

      <Reorder.Group
        axis="x"
        values={shown.map((r) => r.id)}
        onReorder={setIds}
        className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-3"
        as="ul"
      >
        {shown.map((r, i) => (
          <Reorder.Item
            key={r.id}
            value={r.id}
            as="li"
            className="group relative"
            onDragEnd={() => {
              if (ids) reorder.mutate({ kind, ids });
            }}
          >
            <span
              aria-hidden
              className="absolute top-1/2 -left-2 z-10 hidden -translate-y-1/2 cursor-grab rounded-full bg-popover p-0.5 text-muted-foreground shadow-rest group-hover:block active:cursor-grabbing"
            >
              <GripVertical className="size-3.5" />
            </span>
            <PassCard row={r} now={now} index={i} onSignIn={onSignIn} />
          </Reorder.Item>
        ))}
        <li>
          <motion.button
            type="button"
            onClick={onAdd}
            whileHover={{ y: -2 }}
            className="grid h-full min-h-[13.5rem] w-full place-items-center content-center gap-2 rounded-surface border-2 border-dashed border-hairline text-muted-foreground hover:border-foreground/30 hover:text-foreground"
          >
            <Plus className="size-5" aria-hidden />
            <span className="text-sm font-medium">{t('accounts.newPass')}</span>
            <span className="max-w-44 text-center text-2xs">
              {t('accounts.newPassHint', { agent: AGENT_LABELS[kind] })}
            </span>
          </motion.button>
        </li>
      </Reorder.Group>

      {rows.length > 1 && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Switch
            checked={returnToFirst}
            disabled={policy.isPending}
            onCheckedChange={(v) => policy.mutate({ kind, returnToFirst: v })}
          />
          {t('accounts.policy.returnToFirst')}
        </label>
      )}
    </section>
  );
}
