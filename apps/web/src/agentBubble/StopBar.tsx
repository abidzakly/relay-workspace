import { OctagonX, Square, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { describeError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useBubbleStore } from './bubbleStore';
import { RUN_GROUPS, type RunItem } from './runItems';
import { useStopItems, type StopLevel } from './stopOps';

/** At the list's foot while rows are picked: Stop, Force stop (asks first), and a way to let go of the picks. */
export function StopBar({ picked }: { picked: readonly RunItem[] }) {
  const { t } = useTranslation();
  const setPicked = useBubbleStore((s) => s.setPicked);
  const stop = useStopItems();
  const { confirm, confirmDialog } = useConfirm();
  if (picked.length === 0) return null;
  const n = picked.length;

  const run = (level: StopLevel) =>
    stop.mutate({ items: picked, level }, { onSuccess: (r) => r.failed === 0 && setPicked([]) });

  const force = async () => {
    const counts = RUN_GROUPS.flatMap((g) => {
      const c = picked.filter((it) => it.group === g).length;
      return c > 0
        ? [t('agentBubble.stop.groupCount', { group: t(`agentBubble.groups.${g}`), count: c })]
        : [];
    });
    const ok = await confirm({
      title: t('agentBubble.stop.confirmTitle', { count: n }),
      description: (
        <>
          <span className="block font-medium text-foreground">{counts.join(' · ')}</span>
          <span className="mt-2 block">{t('agentBubble.stop.confirmBody')}</span>
        </>
      ),
      confirmLabel: t('agentBubble.stop.force'),
      destructive: true,
    });
    if (ok) run('force');
  };

  const failed = stop.data && stop.data.failed > 0 ? stop.data : null;

  return (
    <div
      role="toolbar"
      aria-label={t('agentBubble.stop.count', { count: n })}
      className="grid gap-1.5 border-t border-hairline bg-card/60 px-3 py-2"
    >
      <div className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
          {t('agentBubble.stop.count', { count: n })}
        </span>
        <BarButton
          icon={Square}
          label={t('agentBubble.stop.stop')}
          hint={t('agentBubble.stop.stopHint')}
          disabled={stop.isPending}
          onClick={() => run('stop')}
        />
        <BarButton
          icon={OctagonX}
          label={t('agentBubble.stop.force')}
          hint={t('agentBubble.stop.forceHint')}
          danger
          disabled={stop.isPending}
          onClick={() => void force()}
        />
        <button
          type="button"
          onClick={() => setPicked([])}
          aria-label={t('agentBubble.stop.clear')}
          title={t('agentBubble.stop.clear')}
          className="grid size-7 place-items-center rounded-control text-muted-foreground hover:bg-card hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
      {failed && (
        <p className="text-2xs text-destructive">
          {t('agentBubble.stop.failed', { failed: failed.failed, total: failed.total })}
        </p>
      )}
      {stop.error && <p className="text-2xs text-destructive">{describeError(stop.error)}</p>}
      {confirmDialog}
    </div>
  );
}

function BarButton({
  icon: Icon,
  label,
  hint,
  onClick,
  disabled,
  danger = false,
}: {
  icon: typeof Square;
  label: string;
  hint: string;
  onClick: () => void;
  disabled: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={hint}
      className={cn(
        'inline-flex h-7 items-center gap-1 rounded-control bg-background/60 px-2 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50',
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
