import { useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { isConversationKind } from '@relay/shared';
import { toast } from '@/components/toast';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { useBulkSessions, type BulkOp } from '@/lib/bulkSessions';
import { isChat } from '@/lib/chatApi';
import { useSessions, type SessionView } from '@/lib/sessionApi';
import { useEndParts } from './EndPartsDialog';
import { chainToEnd } from './sessionParts';
import { helperState } from './Helper';
import { ContextMenu, useContextMenu, type MenuItem } from './rowMenu';

/**
 * The menu of a workspace session (an agent, terminal or app outside the chats), for the Focus rail, the Classic dock
 * and the agent bubble: Rename, Resume, Pause, Open in the Cockpit, Select and End (Delete, for a chat in the bubble). Which ones show depends on what the
 * session is and where the list is (each `on…` given turns its item on).
 */
export interface SessionMenuOptions {
  /** Rename in place (agents only). */
  onRename?: (s: SessionView) => void;
  /** Opens the session: Resume on a paused agent (it starts again on the next message). */
  onOpen?: (s: SessionView) => void;
  /** The bubble: open it in the Cockpit. */
  onOpenInCockpit?: (s: SessionView) => void;
  /** The rail: pick it for the bulk bar. */
  onSelect?: (s: SessionView) => void;
}

export function useSessionMenu(
  label: (s: SessionView) => string,
  opts: SessionMenuOptions,
): {
  itemsFor: (s: SessionView) => MenuItem[];
  /** Put on a row: a right-click opens the session's menu at the pointer. */
  onContextMenu: (e: ReactMouseEvent<HTMLElement>, s: SessionView) => void;
  /** The right-click menu and the End confirm; render once beside the list. */
  menu: ReactNode;
} {
  const { t } = useTranslation();
  const bulk = useBulkSessions();
  const { confirm, confirmDialog } = useConfirm();
  const { choose, choiceDialog } = useEndParts();
  const all = useSessions().data;
  const ctx = useContextMenu();
  const [target, setTarget] = useState<SessionView | null>(null);

  const run = (s: SessionView, op: BulkOp, ids: readonly string[] = [s.id]) =>
    bulk.mutate(
      { ids: [...ids], op },
      {
        onSuccess: (r) => {
          if (r.failed > 0) toast.error(t('cockpit.sessionMenu.failed', { name: label(s) }));
        },
        onError: () => toast.error(t('cockpit.sessionMenu.failed', { name: label(s) })),
      },
    );

  const itemsFor = (s: SessionView): MenuItem[] => {
    const agent = isConversationKind(s.kind);
    const paused = s.state === 'exited' && Boolean(s.restorable);
    const live = s.state !== 'exited';
    const out: MenuItem[] = [];
    if (agent && opts.onRename) {
      const rename = opts.onRename;
      out.push({ key: 'rename', label: t('cockpit.sessionMenu.rename'), run: () => rename(s) });
    }
    if (paused && opts.onOpen) {
      const open = opts.onOpen;
      out.push({ key: 'resume', label: t('cockpit.sessionMenu.resume'), run: () => open(s) });
    }
    // A kept agent that is not mid-turn can stop and resume on its next message.
    if (agent && live && helperState(s) !== 'working') {
      out.push({
        key: 'pause',
        label: t('cockpit.sessionMenu.pause'),
        run: () => run(s, { kind: 'pause' }),
      });
    }
    if (opts.onOpenInCockpit) {
      const open = opts.onOpenInCockpit;
      out.push({
        key: 'cockpit',
        label: t('cockpit.sessionMenu.openInCockpit'),
        run: () => open(s),
      });
    }
    if (opts.onSelect) {
      const select = opts.onSelect;
      out.push({ key: 'select', label: t('cockpit.sessionMenu.select'), run: () => select(s) });
    }
    // Ending a chat deletes it, so it says so.
    const chat = isChat(s);
    const endLabel = chat ? t('cockpit.chats.delete') : t('cockpit.sessionMenu.end');
    out.push({
      key: 'end',
      label: endLabel,
      danger: true,
      run: async () => {
        // The live part of a work with earlier parts: end this part, or all of them.
        const chain = all ? chainToEnd(s, all) : null;
        if (chain) {
          const pick = await choose({ name: label(s), total: chain.length, chat });
          if (pick) run(s, { kind: 'end' }, pick === 'all' ? chain.map((p) => p.id) : [s.id]);
          return;
        }
        const ok = await confirm({
          title: chat
            ? t('cockpit.chats.deleteTitle', { name: label(s) })
            : t('cockpit.sessionMenu.endTitle', { name: label(s) }),
          description: chat ? t('cockpit.chats.deleteBody') : t('cockpit.sessionMenu.endBody'),
          confirmLabel: endLabel,
          destructive: true,
        });
        if (ok) run(s, { kind: 'end' });
      },
    });
    return out;
  };

  const onContextMenu = (e: ReactMouseEvent<HTMLElement>, s: SessionView) => {
    setTarget(s);
    ctx.onContextMenu(e);
  };

  const menu = (
    <>
      <ContextMenu
        state={ctx}
        label={t('cockpit.sessionMenu.label')}
        items={target ? itemsFor(target) : []}
      />
      {confirmDialog}
      {choiceDialog}
    </>
  );
  return { itemsFor, onContextMenu, menu };
}
