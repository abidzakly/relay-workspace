import { useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@/components/toast';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { ContextMenu, useContextMenu, type MenuItem } from '@/cockpit/rowMenu';
import { useSessionMenu } from '@/cockpit/sessionMenu';
import type { SessionView } from '@/lib/sessionApi';
import { isStoppable, type RunItem } from './runItems';
import { useStopItems, type StopLevel } from './stopOps';

/**
 * A right-click on a row of the bubble's list: Open, Stop and Force stop (as the stop bar does, for this one row), then
 * the session's own menu (Pause, Resume, Open in the Cockpit, End) or, for a build, Open in Builds.
 */
export function useRunMenu({
  labelOf,
  onOpen,
  onOpenInCockpit,
  onOpenBuilds,
}: {
  labelOf: (it: RunItem) => string;
  onOpen: (it: RunItem) => void;
  onOpenInCockpit: (s: SessionView) => void;
  onOpenBuilds: () => void;
}): {
  onContextMenu: (e: ReactMouseEvent<HTMLElement>, it: RunItem) => void;
  menu: ReactNode;
} {
  const { t } = useTranslation();
  const ctx = useContextMenu();
  const [target, setTarget] = useState<RunItem | null>(null);
  const stop = useStopItems();
  const { confirm, confirmDialog } = useConfirm();
  const sessionLabel = (s: SessionView) =>
    labelOf({ key: `s:${s.id}`, kind: 'agent', group: 'agents', at: 0, session: s });
  const sessionMenu = useSessionMenu(sessionLabel, {
    onOpen: (s) => onOpen({ key: `s:${s.id}`, kind: 'agent', group: 'agents', at: 0, session: s }),
    onOpenInCockpit,
  });

  const doStop = (it: RunItem, level: StopLevel) =>
    stop.mutate(
      { items: [it], level },
      {
        onSuccess: (r) => {
          if (r.failed > 0) toast.error(t('agentBubble.menu.stopFailed', { name: labelOf(it) }));
        },
        onError: () => toast.error(t('agentBubble.menu.stopFailed', { name: labelOf(it) })),
      },
    );

  const itemsFor = (it: RunItem): MenuItem[] => {
    const out: MenuItem[] = [
      { key: 'open', label: t('agentBubble.menu.open'), run: () => onOpen(it) },
    ];
    const running =
      'session' in it
        ? it.session.state !== 'exited'
        : it.build.job.status === 'queued' || it.build.job.status === 'running';
    if (isStoppable(it) && running) {
      out.push(
        { key: 'stop', label: t('agentBubble.stop.stop'), run: () => doStop(it, 'stop') },
        {
          key: 'force',
          label: t('agentBubble.stop.force'),
          run: async () => {
            const ok = await confirm({
              title: t('agentBubble.stop.confirmTitle', { count: 1 }),
              description: t('agentBubble.stop.confirmBody'),
              confirmLabel: t('agentBubble.stop.force'),
              destructive: true,
            });
            if (ok) doStop(it, 'force');
          },
        },
      );
    }
    if ('session' in it) {
      // Pause would repeat Force stop for an agent; the rest of the session's menu follows.
      out.push(...sessionMenu.itemsFor(it.session).filter((m) => m.key !== 'pause'));
    } else {
      out.push({ key: 'builds', label: t('agentBubble.openInBuilds'), run: onOpenBuilds });
    }
    return out;
  };

  const onContextMenu = (e: ReactMouseEvent<HTMLElement>, it: RunItem) => {
    setTarget(it);
    ctx.onContextMenu(e);
  };

  const menu = (
    <>
      <ContextMenu
        state={ctx}
        label={t('agentBubble.menu.label')}
        items={target ? itemsFor(target) : []}
      />
      {sessionMenu.menu}
      {confirmDialog}
    </>
  );
  return { onContextMenu, menu };
}
