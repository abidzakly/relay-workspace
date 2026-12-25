import {
  FolderInput,
  Pause,
  Pencil,
  Pin,
  PinOff,
  Sparkles,
  Square,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { isConversationKind } from '@relay/shared';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { describeError } from '@/lib/api';
import { useBulkSessions, type BulkOp } from '@/lib/bulkSessions';
import { useChatConfig } from '@/lib/chatApi';
import type { SessionView } from '@/lib/sessionApi';
import { cn } from '@/lib/utils';
import { RowMenu } from './rowMenu';
import { useDropMissing, useSelection } from './chatSelection';
import { helperState } from './Helper';

/**
 * What can be done to the rows picked in the sidebar, at its foot while any are picked. Chats: pin, move to a project,
 * rename, pause, delete. Workspace sessions: rename, pause, end. One call per row; a partial failure says how many.
 */
export function BulkBar({
  sessions,
  className,
}: {
  sessions: readonly SessionView[];
  className?: string;
}) {
  const { t } = useTranslation();
  const ids = useSelection((s) => s.ids);
  const scope = useSelection((s) => s.scope);
  const clear = useSelection((s) => s.clear);
  const rename = useSelection((s) => s.rename);
  const bulk = useBulkSessions();
  const config = useChatConfig();
  const { confirm, confirmDialog } = useConfirm();
  useDropMissing(sessions.map((s) => s.id));

  // Esc lets go of the picked rows (a dialog or menu that is open takes its own Esc first).
  useEffect(() => {
    if (ids.length === 0) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      clear();
    };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [ids.length, clear]);

  const picked = sessions.filter((s) => ids.includes(s.id));
  if (picked.length === 0 || !scope) return null;

  const chats = scope === 'chats';
  const n = picked.length;
  const run = (op: BulkOp, of = picked) =>
    bulk.mutate({ ids: of.map((s) => s.id), op }, { onSuccess: (r) => r.failed === 0 && clear() });
  const allPinned = picked.every((s) => s.chat?.pinned);
  const projects = config.data?.projects ?? [];
  // A kept agent that is not mid-turn can stop and resume on its next message.
  const pausable = picked.filter(
    (s) => isConversationKind(s.kind) && s.state !== 'exited' && helperState(s) !== 'working',
  );
  const agents = picked.every((s) => isConversationKind(s.kind));

  const remove = async () => {
    const ok = await confirm({
      title: t(chats ? 'cockpit.bulk.deleteTitle' : 'cockpit.bulk.endTitle', { count: n }),
      description: t(chats ? 'cockpit.bulk.deleteBody' : 'cockpit.bulk.endBody'),
      confirmLabel: t(chats ? 'cockpit.bulk.delete' : 'cockpit.bulk.end'),
      destructive: true,
    });
    if (ok) run({ kind: 'end' });
  };

  const failed = bulk.data && bulk.data.failed > 0 ? bulk.data : null;

  return (
    <div
      role="toolbar"
      aria-label={t('cockpit.bulk.actions')}
      className={cn('grid gap-1.5 border-t border-hairline bg-card/60 px-2 py-2', className)}
    >
      <div className="flex items-center gap-2 px-1">
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
          {t('cockpit.bulk.count', { count: n })}
        </span>
        <button
          type="button"
          onClick={clear}
          aria-label={t('cockpit.bulk.clear')}
          title={`${t('cockpit.bulk.clear')} · Esc`}
          className="grid size-6 place-items-center rounded-control text-muted-foreground hover:bg-card hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
      <div className="flex flex-wrap gap-1">
        {chats && (
          <Action
            icon={allPinned ? PinOff : Pin}
            label={allPinned ? t('cockpit.bulk.unpin') : t('cockpit.bulk.pin')}
            onClick={() => run({ kind: 'patch', patch: { pinned: !allPinned } })}
          />
        )}
        {chats && projects.length > 0 && (
          <RowMenu
            label={t('cockpit.bulk.moveTo')}
            up
            className="bg-background/60"
            trigger={
              <>
                <FolderInput className="size-3.5" aria-hidden />
                {t('cockpit.bulk.moveTo')}
              </>
            }
            items={[
              ...projects.map((p) => ({
                key: `p:${p.id}`,
                label: p.name,
                run: () => run({ kind: 'patch', patch: { pinned: false, projectId: p.id } }),
              })),
              {
                key: 'p:none',
                label: t('cockpit.bulk.noProject'),
                run: () => run({ kind: 'patch', patch: { pinned: false, projectId: null } }),
              },
            ]}
          />
        )}
        {agents && n === 1 && (
          <Action
            icon={Pencil}
            label={t('cockpit.bulk.rename')}
            onClick={() => {
              rename(picked[0]!.id);
              clear();
            }}
          />
        )}
        {agents && n > 1 && (
          <Action
            icon={Sparkles}
            label={t('cockpit.bulk.renameAi')}
            onClick={() => run({ kind: 'renameAi' })}
          />
        )}
        {pausable.length > 0 && (
          <Action
            icon={Pause}
            label={t('cockpit.bulk.pause')}
            onClick={() => run({ kind: 'pause' }, pausable)}
          />
        )}
        <Action
          icon={chats ? Trash2 : Square}
          label={chats ? t('cockpit.bulk.delete') : t('cockpit.bulk.end')}
          danger
          onClick={() => void remove()}
        />
      </div>
      {failed && (
        <p className="px-1 text-2xs text-destructive">
          {t('cockpit.bulk.failed', { failed: failed.failed, total: failed.total })}
        </p>
      )}
      {bulk.error && <p className="px-1 text-2xs text-destructive">{describeError(bulk.error)}</p>}
      {confirmDialog}
    </div>
  );
}

function Action({
  icon: Icon,
  label,
  onClick,
  danger = false,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex h-7 items-center gap-1 rounded-control bg-background/60 px-2 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        danger
          ? 'text-destructive hover:bg-destructive/10'
          : 'text-muted-foreground hover:bg-card hover:text-foreground',
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      {label}
    </button>
  );
}
