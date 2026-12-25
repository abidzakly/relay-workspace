import { AnimatePresence, motion, type PanInfo } from 'motion/react';
import { useLayoutEffect, useRef, useState } from 'react';
import { usePublishHeight } from '../island';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';
import { ActionButton, CloseRing, CountBadge, ToastIcon, Wash, attention } from '../parts';
import { useToastStore, visibleToasts, type Toast } from '../store';
import type { LayoutProps } from '../Toaster';

/**
 * Glass stack: the corner deck. At rest the newest card sits in front and the older ones peek out behind it, smaller
 * and fainter. Point at the deck (or tab into it) and it fans out into a list; the timers wait meanwhile. Each card
 * can be flicked away to the right.
 */

const GAP = 8;
const PEEK = 14;

export function GlassStack({ expressive, hovered, setHovered }: LayoutProps) {
  const toasts = visibleToasts(useToastStore((s) => s.toasts));
  const reduced = useReducedMotion();
  const [heights, setHeights] = useState<Record<string, number>>({});
  const front = toasts.at(-1);
  const frontH = front ? (heights[front.id] ?? 64) : 0;
  const expanded = hovered && toasts.length > 0;
  // An island moved to this corner rises above the deck.
  const deck = usePublishHeight<HTMLDivElement>('--toast-stack-h');

  // Newest first: index 0 is the front card.
  const order = [...toasts].reverse();
  let acc = 0;
  const offsets = order.map((t) => {
    const y = acc;
    acc += (heights[t.id] ?? 64) + GAP;
    return y;
  });
  const total = Math.max(0, acc - GAP);
  const restH = frontH + Math.min(order.length - 1, 2) * PEEK;

  return (
    <div className="pointer-events-none fixed right-[calc(0.75rem+var(--agent-bubble-right,0px))] bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+var(--agent-bubble-bottom,0px))] z-[70] w-[min(23rem,calc(100vw-1.5rem))]">
      <motion.div
        ref={deck}
        className={cn('relative', toasts.length > 0 && 'pointer-events-auto')}
        animate={{ height: expanded ? total : restH }}
        transition={SPRING.settle}
        onPointerEnter={() => setHovered(true)}
        onPointerLeave={() => setHovered(false)}
      >
        <AnimatePresence initial={false}>
          {order.map((t, i) => (
            <Card
              key={t.id}
              toast={t}
              index={i}
              y={expanded ? -offsets[i]! : -i * PEEK}
              height={expanded || i === 0 ? undefined : frontH}
              expanded={expanded}
              expressive={expressive}
              reduced={reduced}
              onHeight={(h) => setHeights((m) => (m[t.id] === h ? m : { ...m, [t.id]: h }))}
            />
          ))}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}

function Card({
  toast,
  index,
  y,
  height,
  expanded,
  expressive,
  reduced,
  onHeight,
}: {
  toast: Toast;
  index: number;
  y: number;
  height: number | undefined;
  expanded: boolean;
  expressive: boolean;
  reduced: boolean;
  onHeight: (h: number) => void;
}) {
  const dismiss = useToastStore((s) => s.dismiss);
  const inner = useRef<HTMLDivElement>(null);
  const report = useRef(onHeight);
  report.current = onHeight;
  const [flung, setFlung] = useState(false);

  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const ro = new ResizeObserver(() => report.current(el.offsetHeight));
    ro.observe(el);
    report.current(el.offsetHeight);
    return () => ro.disconnect();
  }, []);

  const behind = !expanded && index > 0;
  const scale = expanded ? 1 : 1 - index * 0.05;
  const enter = expressive ? SPRING.wobble : SPRING.settle;

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.x > 90 || info.velocity.x > 600) {
      setFlung(true);
      dismiss(toast.id);
    }
  };

  return (
    <motion.div
      layout={false}
      className="absolute inset-x-0 bottom-0 origin-bottom"
      style={{ zIndex: 10 - index }}
      // No `filter` on an ancestor of the glass: it would cut off the backdrop the glass blurs.
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 48, scale: 0.9 }}
      animate={{
        opacity: index > 2 ? 0 : behind ? 1 - index * 0.18 : 1,
        y,
        scale,
        height: height ?? 'auto',
      }}
      exit={
        reduced
          ? { opacity: 0 }
          : flung
            ? { opacity: 0, x: 380, transition: { duration: 0.22, ease: 'easeOut' } }
            : { opacity: 0, scale: 0.92, y: y + 16 }
      }
      transition={enter}
    >
      <motion.div
        drag={reduced ? false : 'x'}
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={{ left: 0.08, right: 0.9 }}
        dragSnapToOrigin
        onDragEnd={onDragEnd}
        style={{ touchAction: 'pan-y' }}
        className={cn(
          'glass',
          'relative isolate h-full overflow-hidden rounded-[22px] text-foreground',
          !behind && 'cursor-grab active:cursor-grabbing',
        )}
      >
        <Wash type={toast.type} />
        <div ref={inner}>
          <motion.div
            key={toast.type === 'error' ? toast.rev : 'still'}
            animate={{ ...attention(toast.type, expressive, reduced), opacity: behind ? 0 : 1 }}
            transition={{ duration: 0.45, opacity: { duration: 0.18 } }}
            className="flex items-start gap-3 p-3.5"
          >
            <ToastIcon type={toast.type} burst={expressive && !reduced} rev={toast.rev} />
            <div className="min-w-0 flex-1 pt-1">
              <div className="flex items-center gap-1.5">
                <motion.p
                  key={`${toast.type}:${toast.title}`}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={SPRING.settle}
                  className="min-w-0 truncate text-sm leading-5 font-medium"
                >
                  {toast.title}
                </motion.p>
                <CountBadge count={toast.count} rev={toast.rev} />
              </div>
              {toast.description ? (
                <p className="mt-0.5 line-clamp-3 text-xs leading-5 text-muted-foreground">
                  {toast.description}
                </p>
              ) : null}
              {toast.action ? (
                <div className="mt-2.5">
                  <ActionButton toast={toast} onDone={() => dismiss(toast.id)} />
                </div>
              ) : null}
            </div>
            <CloseRing
              toast={toast}
              onClose={() => dismiss(toast.id)}
              className="-mt-0.5 -mr-0.5"
            />
          </motion.div>
        </div>
      </motion.div>
    </motion.div>
  );
}
