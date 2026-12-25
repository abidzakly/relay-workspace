import { useTranslation } from 'react-i18next';
import { tasksShipComplete, type CockpitSession, type SessionTasks } from '@relay/shared';
import { cn } from '@/lib/utils';

/** An agent's checklist progress on a session row: a quiet `3/7`, green once every task is done. */
export function TaskCount({
  session,
  tasks,
  className,
}: {
  session?: Pick<CockpitSession, 'tasks' | 'ship'>;
  tasks?: SessionTasks;
  className?: string;
}) {
  const { t } = useTranslation();
  if (!tasks) return null;
  const all = tasks.done === tasks.total && (!session || tasksShipComplete(session));
  const label = t('cockpit.tasks.progress', { done: tasks.done, total: tasks.total });
  return (
    <span
      title={tasks.current && !all ? `${label} · ${tasks.current}` : label}
      className={cn(
        'shrink-0 text-2xs tabular-nums',
        all ? 'text-moss' : 'text-muted-foreground',
        className,
      )}
    >
      <span aria-hidden>
        {tasks.done}/{tasks.total}
      </span>
      <span className="sr-only">{label}</span>
    </span>
  );
}
