import {
  ChevronDown,
  ChevronRight,
  MessagesSquare,
  Minimize2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CHAT_SLIM_KEEP_TURNS,
  CHAT_STORAGE_IDLE_DAYS,
  type ChatStorageItem,
  type GlobalConfigPublic,
} from '@relay/shared';
import { Spinner } from '@/components/loading';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { NumberField } from '@/components/ui/number-field';
import {
  sizeLabel,
  useChatBreakdown,
  useChatStorage,
  useDeleteStoredChat,
  useSlimChat,
} from '@/lib/chatStorageApi';
import { useSaveGlobal } from '@/lib/settingsApi';
import { ErrorAlert } from './SectionCard';

/**
 * Settings → Storage → Chats: every kept chat with its size (Relay's copy + the agent transcript), the heaviest and the
 * long-untouched ones first, why each is big, and Slim / Delete. Nothing is removed without a click.
 */
export function ChatStorageSection({ settings }: { settings: GlobalConfigPublic }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const report = useChatStorage({ enabled: open });
  const save = useSaveGlobal();
  const slim = useSlimChat();
  const remove = useDeleteStoredChat();
  const [note, setNote] = useState<string | null>(null);
  const data = report.data;
  const byId = new Map((data?.chats ?? []).map((c) => [c.id, c]));
  const pick = (ids: readonly string[]) =>
    ids.map((id) => byId.get(id)).filter((c): c is ChatStorageItem => c !== undefined);
  const total = (data?.chats ?? []).reduce((n, c) => n + c.bytes, 0);

  const actions = {
    slim: (c: ChatStorageItem) =>
      slim.mutate(c.id, {
        onSuccess: (r) =>
          setNote(
            t('settings.storageChats.slimmed', {
              before: sizeLabel(r.bytesBefore),
              after: sizeLabel(r.bytesAfter),
            }),
          ),
      }),
    remove: (c: ChatStorageItem) =>
      remove.mutate(c.id, {
        onSuccess: (r) => setNote(t('settings.storageChats.deleted', { size: sizeLabel(r.bytes) })),
      }),
    pending: slim.isPending || remove.isPending,
  };

  return (
    <section className="grid gap-3 border-t border-hairline pt-4">
      <div className="flex items-start justify-between gap-4">
        <div className="grid gap-1">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <MessagesSquare className="size-4" aria-hidden />
            {t('settings.storageChats.title')}
          </h3>
          <p className="text-xs text-muted-foreground">{t('settings.storageChats.hint')}</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => (open ? void report.refetch() : setOpen(true))}
          disabled={report.isFetching}
        >
          {report.isFetching ? <Spinner aria-hidden /> : <RefreshCw aria-hidden />}
          {open ? t('settings.storageChats.refresh') : t('settings.storageChats.load')}
        </Button>
      </div>

      <label className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-muted-foreground">{t('settings.storageChats.badgeLabel')}</span>
        <NumberField
          className="w-24"
          aria-label={t('settings.storageChats.badgeLabel')}
          aria-describedby="chat-badge-hint"
          min={1}
          max={100_000}
          step={5}
          precision={0}
          value={settings.storageCleanup.chatBadgeMb}
          disabled={save.isPending}
          onCommit={(chatBadgeMb) => {
            if (chatBadgeMb !== settings.storageCleanup.chatBadgeMb)
              save.mutate({
                patch: (s) => ({ ...s, storageCleanup: { ...s.storageCleanup, chatBadgeMb } }),
              });
          }}
        />
        <span className="text-muted-foreground">{t('settings.storageChats.badgeUnit')}</span>
      </label>
      <p id="chat-badge-hint" className="-mt-2 text-xs text-muted-foreground">
        {t('settings.storageChats.badgeHint')}
      </p>

      {note && <p className="text-xs text-muted-foreground">{note}</p>}

      {data && (
        <>
          {data.chats.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('settings.storageChats.none')}</p>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                {t('settings.storageChats.total', {
                  count: data.chats.length,
                  size: sizeLabel(total),
                })}
              </p>
              <ChatGroup
                title={t('settings.storageChats.biggest')}
                chats={pick(data.biggest)}
                actions={actions}
              />
              <ChatGroup
                title={t('settings.storageChats.idle', { count: CHAT_STORAGE_IDLE_DAYS })}
                chats={pick(data.idle)}
                actions={actions}
              />
              <ChatGroup
                title={t('settings.storageChats.all')}
                chats={data.chats}
                actions={actions}
                collapsed
              />
            </>
          )}
        </>
      )}
      <ErrorAlert error={report.error ?? slim.error ?? remove.error ?? save.error} />
    </section>
  );
}

interface Actions {
  slim: (c: ChatStorageItem) => void;
  remove: (c: ChatStorageItem) => void;
  pending: boolean;
}

function ChatGroup({
  title,
  chats,
  actions,
  collapsed = false,
}: {
  title: string;
  chats: readonly ChatStorageItem[];
  actions: Actions;
  collapsed?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(!collapsed);
  return (
    <div className="grid gap-1">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex items-center gap-1 text-left text-sm font-medium"
      >
        {open ? (
          <ChevronDown className="size-4" aria-hidden />
        ) : (
          <ChevronRight className="size-4" aria-hidden />
        )}
        {title}
        <span className="font-mono text-2xs text-muted-foreground">{chats.length}</span>
      </button>
      {open &&
        (chats.length === 0 ? (
          <p className="pl-5 text-xs text-muted-foreground">
            {t('settings.storageChats.noneIdle')}
          </p>
        ) : (
          <ul className="grid">
            {chats.map((c) => (
              <ChatRow key={c.id} c={c} actions={actions} />
            ))}
          </ul>
        ))}
    </div>
  );
}

function ChatRow({ c, actions }: { c: ChatStorageItem; actions: Actions }) {
  const { t } = useTranslation();
  const { confirm, confirmDialog } = useConfirm();
  const [why, setWhy] = useState(false);
  const relay = c.parts.log + c.parts.attachments;
  const slimBlocked = c.busy
    ? t('settings.storageChats.slimBusy')
    : !c.canSlim
      ? t('settings.storageChats.slimNone')
      : null;
  const del = async () => {
    const ok = await confirm({
      title: t('settings.storageChats.deleteTitle', { name: c.title }),
      description: t(
        c.busy ? 'settings.storageChats.deleteBodyBusy' : 'settings.storageChats.deleteBody',
        { size: sizeLabel(c.bytes) },
      ),
      confirmLabel: t('settings.storageChats.delete'),
      destructive: true,
    });
    if (ok) actions.remove(c);
  };
  return (
    <li className="grid gap-1 border-t border-hairline py-2">
      <div className="flex min-w-0 items-start gap-3">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm" title={c.title}>
            {c.title}
          </span>
          <span className="block text-xs text-muted-foreground">
            {[
              c.chat ? null : t('settings.storageChats.agentSession'),
              c.busy ? t('settings.storageChats.running') : null,
              t('settings.storageChats.lastActive', {
                date: new Date(c.lastActiveAt).toLocaleDateString(),
              }),
              c.engine
                ? t('settings.storageChats.parts', {
                    relay: sizeLabel(relay),
                    transcript: sizeLabel(c.parts.transcript),
                  })
                : t('settings.storageChats.noTranscript', { relay: sizeLabel(relay) }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        <span className="shrink-0 font-mono text-xs">{sizeLabel(c.bytes)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" onClick={() => setWhy((w) => !w)} aria-expanded={why}>
          {why ? t('settings.storageChats.hideWhy') : t('settings.storageChats.why')}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={slimBlocked !== null || actions.pending}
          title={slimBlocked ?? t('settings.storageChats.slimHint', { keep: CHAT_SLIM_KEEP_TURNS })}
          onClick={() => actions.slim(c)}
        >
          <Minimize2 aria-hidden />
          {t('settings.storageChats.slim')}
        </Button>
        <Button variant="outline" size="sm" disabled={actions.pending} onClick={() => void del()}>
          <Trash2 aria-hidden />
          {t('settings.storageChats.delete')}
        </Button>
      </div>
      {why && <Breakdown id={c.id} />}
      {confirmDialog}
    </li>
  );
}

function Breakdown({ id }: { id: string }) {
  const { t } = useTranslation();
  const q = useChatBreakdown(id);
  if (q.isPending) return <Spinner aria-hidden />;
  if (q.error || !q.data) return <ErrorAlert error={q.error} />;
  const b = q.data;
  const max = Math.max(1, ...b.categories.map((c) => c.bytes));
  return (
    <div className="grid gap-2 rounded-control bg-muted/40 p-2">
      <ul className="grid gap-1">
        {b.categories.map((c) => (
          <li key={c.key} className="grid grid-cols-[10rem_1fr_4.5rem] items-center gap-2 text-xs">
            <span className="truncate">
              {t(`settings.storageChats.categories.${c.key}` as const)}
            </span>
            <span className="h-1.5 rounded-full bg-hairline">
              <span
                className="block h-full rounded-full bg-primary"
                style={{ width: `${Math.max(2, (c.bytes / max) * 100)}%` }}
              />
            </span>
            <span className="text-right font-mono">{sizeLabel(c.bytes)}</span>
          </li>
        ))}
      </ul>
      {b.heaviest.length > 0 && (
        <div className="grid gap-1">
          <p className="text-xs font-medium">{t('settings.storageChats.heaviest')}</p>
          <ul className="grid gap-0.5">
            {b.heaviest.map((h, i) => (
              <li key={i} className="flex gap-2 text-xs text-muted-foreground">
                <span className="min-w-0 flex-1 truncate">
                  {t(`settings.storageChats.categories.${h.key}` as const)} · {h.label}
                  {h.turn !== null ? ` · ${t('settings.storageChats.turn', { n: h.turn })}` : ''}
                </span>
                <span className="font-mono">{sizeLabel(h.bytes)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
