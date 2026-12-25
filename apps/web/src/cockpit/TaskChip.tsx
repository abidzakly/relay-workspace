import { Check, Circle, ListChecks, LoaderCircle } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  summarizeTasks,
  tasksShipComplete,
  type CockpitSession,
  type TaskItem,
} from '@relay/shared';
import { Button } from '@/components/ui/button';
import { FADE_RISE } from '@/lib/motion/patterns';
import { cn } from '@/lib/utils';

/**
 * The agent's checklist in the chat header: a `3/7 tasks` chip that opens the whole list. The list floats over the
 * page (a portal), so the header's scrolling control row does not clip it. `compact` (the AI bubble's status row) shows
 * only `3/7`; the full wording stays for screen readers and the tooltip.
 */
export function TaskChip({
  tasks,
  working,
  session,
  compact = false,
}: {
  tasks: TaskItem[] | null;
  working: boolean;
  session?: Pick<CockpitSession, 'tasks' | 'ship'>;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const place = () => {
      const r = button.current!.getBoundingClientRect();
      setAt({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      const n = e.target as Node;
      if (!button.current?.contains(n) && !panel.current?.contains(n)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const sum = tasks ? summarizeTasks(tasks) : null;
  if (!tasks || !sum) return null;
  const all = sum.done === sum.total && (!session || tasksShipComplete(session));
  const progress = t('cockpit.tasks.progress', { done: sum.done, total: sum.total });

  return (
    <>
      <Button
        ref={button}
        size="sm"
        variant="ghost"
        className={cn(
          'shrink-0 tabular-nums',
          compact ? 'h-7 gap-1 px-1.5 text-xs' : 'h-8 gap-1.5 px-2 text-xs',
          all && 'text-moss',
        )}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={compact ? progress : undefined}
        title={progress}
        onClick={() => setOpen((v) => !v)}
      >
        <ListChecks className="size-3.5" aria-hidden />
        {compact ? (
          <span aria-hidden>
            {sum.done}/{sum.total}
          </span>
        ) : (
          t('cockpit.tasks.chip', { done: sum.done, count: sum.total })
        )}
      </Button>
      {createPortal(
        <AnimatePresence>
          {open && at && (
            <motion.div
              ref={panel}
              role="dialog"
              aria-label={t('cockpit.tasks.title')}
              variants={FADE_RISE}
              initial="hidden"
              animate="shown"
              exit="gone"
              style={{ top: at.top, right: at.right }}
              className="fixed z-50 grid max-h-[60vh] w-80 max-w-[calc(100vw-1rem)] origin-top-right gap-2 overflow-y-auto rounded-sheet border border-hairline bg-popover p-3 shadow-float"
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-medium text-foreground">
                  {t('cockpit.tasks.title')}
                </span>
                <span
                  className={cn(
                    'text-2xs tabular-nums',
                    all ? 'text-moss' : 'text-muted-foreground',
                  )}
                >
                  {all ? t('cockpit.tasks.allDone') : progress}
                </span>
              </div>
              <div aria-hidden className="h-1 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-moss transition-[width]"
                  style={{ width: `${(sum.done / sum.total) * 100}%` }}
                />
              </div>
              <ol className="grid gap-1">
                {tasks.map((item, i) => (
                  <li
                    key={`${i}:${item.text}`}
                    className={cn(
                      'flex items-start gap-2 rounded-control px-1.5 py-1 text-xs',
                      item.status === 'in_progress' && 'bg-moss/10 font-medium text-foreground',
                      item.status === 'done' && 'text-muted-foreground line-through',
                      item.status === 'pending' && 'text-foreground',
                    )}
                  >
                    <TaskMark status={item.status} working={working} />
                    <span className="min-w-0 flex-1 break-words">{item.text}</span>
                    {item.status === 'in_progress' && (
                      <span className="shrink-0 text-2xs text-moss no-underline">
                        {t('cockpit.tasks.now')}
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

function TaskMark({ status, working }: { status: TaskItem['status']; working: boolean }) {
  if (status === 'done')
    return <Check className="mt-0.5 size-3.5 shrink-0 text-moss" aria-hidden />;
  if (status === 'in_progress') {
    return (
      <LoaderCircle
        className={cn('mt-0.5 size-3.5 shrink-0 text-moss', working && 'motion-safe:animate-spin')}
        aria-hidden
      />
    );
  }
  return <Circle className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/60" aria-hidden />;
}
