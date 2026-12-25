import { AnimatePresence, motion, type PanInfo } from 'motion/react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePublishHeight } from '../island';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';
import { CountBadge, TONE, ToastIcon, attention } from '../parts';
import { useToastStore, visibleToasts, type Toast } from '../store';
import type { LayoutProps } from '../Toaster';

const PILL_BOTTOM =
  'calc(max(1.25rem, env(safe-area-inset-bottom)) + var(--scene-dock-h, 0px) + var(--theme-switch-h, 0px))';

/**
 * Minimal pill: small ink pills rising from the bottom centre, newest at the bottom. One line each; point at one to
 * read its detail. The quietest of the three: no glass, no glow, just the words, light or dark with the theme. Flick down to dismiss.
 */
export function Pill({ expressive, hovered, setHovered }: LayoutProps) {
  const toasts = visibleToasts(useToastStore((s) => s.toasts));
  const reduced = useReducedMotion();
  // An island moved to the bottom centre rises above the pills.
  const list = usePublishHeight<HTMLOListElement>('--toast-pill-h');
  return (
    <div
      className="pointer-events-none fixed inset-x-0 z-[70] flex justify-center px-3"
      // Above the Wake/Dream pill (classic) or the scene dock, so neither hides behind the toasts.
      style={{ bottom: PILL_BOTTOM }}
    >
      <motion.ol
        ref={list}
        className="flex max-w-[min(30rem,calc(100vw-1.5rem))] flex-col items-center gap-1.5"
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
      >
        <AnimatePresence initial={false} mode="popLayout">
          {toasts.map((t) => (
            <Item key={t.id} toast={t} open={hovered} expressive={expressive} reduced={reduced} />
          ))}
        </AnimatePresence>
      </motion.ol>
    </div>
  );
}

function Item({
  toast,
  open,
  expressive,
  reduced,
}: {
  toast: Toast;
  open: boolean;
  expressive: boolean;
  reduced: boolean;
}) {
  const dismiss = useToastStore((s) => s.dismiss);
  const { t } = useTranslation();
  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y > 30 || info.velocity.y > 500) dismiss(toast.id);
  };
  return (
    <motion.li
      layout
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 24, scale: 0.85 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.9 }}
      transition={expressive ? SPRING.wobble : SPRING.settle}
      drag={reduced ? false : 'y'}
      dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={{ top: 0.05, bottom: 0.7 }}
      dragSnapToOrigin
      onDragEnd={onDragEnd}
      style={{ borderRadius: 20, touchAction: 'pan-x' }}
      // Follows the theme: a light card pill on paper, the night pill in dark mode.
      className="pointer-events-auto list-none overflow-hidden bg-card text-foreground shadow-lg ring-1 shadow-black/10 ring-hairline dark:bg-popover dark:shadow-black/30 dark:ring-white/10"
    >
      <motion.div
        layout="position"
        key={toast.type === 'error' ? toast.rev : 'still'}
        animate={attention(toast.type, expressive, reduced)}
        transition={{ duration: 0.45 }}
        className="flex min-w-0 items-center gap-2 py-1.5 pr-1.5 pl-2"
      >
        <ToastIcon type={toast.type} size="sm" burst={expressive && !reduced} rev={toast.rev} />
        <span className="min-w-0 truncate text-[13px] font-medium">{toast.title}</span>
        <CountBadge count={toast.count} rev={toast.rev} />
        {toast.action ? (
          <button
            type="button"
            onClick={() => {
              toast.action?.onClick();
              dismiss(toast.id);
            }}
            style={{ color: TONE[toast.type] }}
            className={cn(
              'shrink-0 rounded-full px-2 py-0.5 text-[13px] font-semibold',
              'hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            )}
          >
            {toast.action.label}
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => dismiss(toast.id)}
          aria-label={t('toast.dismiss')}
          className="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </motion.div>
      <AnimatePresence initial={false}>
        {open && toast.description ? (
          <motion.p
            key="desc"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={SPRING.settle}
            className="px-4 text-xs leading-5 text-muted-foreground"
          >
            <span className="block pb-2.5">{toast.description}</span>
          </motion.p>
        ) : null}
      </AnimatePresence>
    </motion.li>
  );
}
