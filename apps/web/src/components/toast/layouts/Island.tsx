import { AnimatePresence, motion, type PanInfo } from 'motion/react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';
import { ISLAND_LAYOUT_ID, useIslandPlacement, useIslandStore } from '../island';
import { IslandFrame } from '../IslandFrame';
import { ActionButton, CloseRing, CountBadge, ToastIcon, Wash, attention } from '../parts';
import { useToastStore, visibleToasts, type Toast } from '../store';
import type { LayoutProps } from '../Toaster';

/**
 * Dynamic Island: one glass shape (top centre unless moved by its grip) that grows into each message and shrinks back. A short message is
 * a pill; one with a line of detail or an action opens into a card. Point at it to see every toast on screen. It
 * borrows the meeting alert's island while it speaks, then hands it back. Flick it toward its edge to dismiss.
 */

const fade = {
  initial: { opacity: 0, filter: 'blur(6px)', scale: 0.96 },
  animate: { opacity: 1, filter: 'blur(0px)', scale: 1 },
  exit: { opacity: 0, filter: 'blur(6px)', scale: 0.96 },
  transition: SPRING.settle,
};

export function Island({ expressive, hovered, setHovered }: LayoutProps) {
  const toasts = visibleToasts(useToastStore((s) => s.toasts));
  const dismiss = useToastStore((s) => s.dismiss);
  const meeting = useIslandStore((s) => s.meeting);
  const setTaken = useIslandStore((s) => s.setToast);
  const reduced = useReducedMotion();
  const { t } = useTranslation();
  const lead = toasts.at(-1);
  const others = toasts.length - 1;
  const list = hovered && others > 0;
  const rich = list || !!lead?.description || !!lead?.action;

  useEffect(() => {
    setTaken(!!lead);
  }, [lead, setTaken]);
  useEffect(() => () => setTaken(false), [setTaken]);

  const place = useIslandPlacement();
  // Away from the screen: up at the top, down at the bottom.
  const out = place.row === 'top' ? -1 : 1;
  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (lead && (info.offset.y * out > 40 || info.velocity.y * out > 500)) dismiss(lead.id);
  };

  return (
    <div className={place.className} style={place.style}>
      <IslandFrame placement={place} active={!!lead}>
        <AnimatePresence>
          {lead ? (
            <motion.section
              key="toast-island"
              layoutId={ISLAND_LAYOUT_ID}
              layout
              aria-label={t('toast.region')}
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 28 * out, scale: 0.8 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: 24 * out, scale: 0.85 }}
              transition={expressive ? SPRING.wobble : SPRING.settle}
              style={{ borderRadius: rich ? 24 : 999, transformOrigin: place.origin }}
              drag={reduced ? false : 'y'}
              dragConstraints={{ top: 0, bottom: 0 }}
              dragElastic={out < 0 ? { top: 0.6, bottom: 0.08 } : { top: 0.08, bottom: 0.6 }}
              dragSnapToOrigin
              onDragEnd={onDragEnd}
              onPointerEnter={() => setHovered(true)}
              onPointerLeave={() => setHovered(false)}
              className={cn(
                'glass',
                'pointer-events-auto relative isolate overflow-hidden text-foreground',
                rich
                  ? 'w-[min(24rem,calc(100vw-1.5rem))]'
                  : 'max-w-[min(26rem,calc(100vw-1.5rem))]',
              )}
            >
              <Wash type={lead.type} />
              <AnimatePresence mode="popLayout" initial={false}>
                {list ? (
                  <motion.div key="list" layout="position" {...fade} className="grid gap-1 p-2">
                    {[...toasts].reverse().map((x) => (
                      <Row key={x.id} toast={x} expressive={expressive} reduced={reduced} />
                    ))}
                  </motion.div>
                ) : rich ? (
                  <motion.div key={`card:${lead.id}`} layout="position" {...fade} className="p-2">
                    <Row toast={lead} expressive={expressive} reduced={reduced} />
                  </motion.div>
                ) : (
                  <Pill
                    key={`pill:${lead.id}`}
                    toast={lead}
                    more={others}
                    meeting={meeting}
                    expressive={expressive}
                    reduced={reduced}
                  />
                )}
              </AnimatePresence>
            </motion.section>
          ) : null}
        </AnimatePresence>
      </IslandFrame>
    </div>
  );
}

function Pill({
  toast,
  more,
  meeting,
  expressive,
  reduced,
}: {
  toast: Toast;
  more: number;
  meeting: boolean;
  expressive: boolean;
  reduced: boolean;
}) {
  const dismiss = useToastStore((s) => s.dismiss);
  const { t } = useTranslation();
  return (
    <motion.div
      layout="position"
      {...fade}
      className="flex min-w-0 items-center gap-2.5 py-1.5 pr-2 pl-1.5"
    >
      <motion.div
        key={toast.type === 'error' ? toast.rev : 'still'}
        animate={attention(toast.type, expressive, reduced)}
        transition={{ duration: 0.45 }}
        className="flex min-w-0 items-center gap-2.5"
      >
        <ToastIcon type={toast.type} size="sm" burst={expressive && !reduced} rev={toast.rev} />
        <motion.span
          key={`${toast.type}:${toast.title}`}
          initial={{ opacity: 0, x: -4 }}
          animate={{ opacity: 1, x: 0 }}
          transition={SPRING.settle}
          className="min-w-0 truncate text-sm font-medium"
        >
          {toast.title}
        </motion.span>
      </motion.div>
      <CountBadge count={toast.count} rev={toast.rev} />
      {more > 0 ? (
        <span className="shrink-0 rounded-full bg-foreground/8 px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
          +{more}
        </span>
      ) : null}
      {meeting ? (
        <span
          className="size-1.5 shrink-0 rounded-full bg-emphasis"
          title={t('toast.meetingBehind')}
          aria-label={t('toast.meetingBehind')}
        />
      ) : null}
      <CloseRing toast={toast} onClose={() => dismiss(toast.id)} />
    </motion.div>
  );
}

function Row({
  toast,
  expressive,
  reduced,
}: {
  toast: Toast;
  expressive: boolean;
  reduced: boolean;
}) {
  const dismiss = useToastStore((s) => s.dismiss);
  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0, ...attention(toast.type, expressive, reduced) }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={SPRING.settle}
      className="flex items-start gap-3 rounded-[18px] p-1.5"
    >
      <ToastIcon type={toast.type} burst={expressive && !reduced} rev={toast.rev} />
      <div className="min-w-0 flex-1 pt-1">
        <div className="flex items-center gap-1.5">
          <p className="min-w-0 truncate text-sm leading-5 font-medium">{toast.title}</p>
          <CountBadge count={toast.count} rev={toast.rev} />
        </div>
        {toast.description ? (
          <p className="mt-0.5 line-clamp-3 text-xs leading-5 text-muted-foreground">
            {toast.description}
          </p>
        ) : null}
        {toast.action ? (
          <div className="mt-2">
            <ActionButton toast={toast} onDone={() => dismiss(toast.id)} />
          </div>
        ) : null}
      </div>
      <CloseRing toast={toast} onClose={() => dismiss(toast.id)} />
    </motion.div>
  );
}
