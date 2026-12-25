import { AnimatePresence, motion } from 'motion/react';
import { useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { useNarrow } from '@/workspace/useMedia';
import { BodyPortal } from './BodyPortal';
import { slotContainer, useIslandDragStore } from './island';
import { ISLAND_SLOTS, effectiveSlot, type IslandSlot } from './islandSlots';

/**
 * Where the island will land, shown only while it is dragged: the screen in six lit zones (two on a phone), and the
 * target zone lights up with its name. Each slot's resting centre is measured here, from invisible island-sized boxes
 * in the real slot containers, so the snap and the picture always agree.
 */
export function DropTargets() {
  const dragging = useIslandDragStore((s) => s.dragging);
  return <BodyPortal>{dragging ? <Targets /> : null}</BodyPortal>;
}

function Targets() {
  const { t } = useTranslation();
  const size = useIslandDragStore((s) => s.size);
  const target = useIslandDragStore((s) => s.target);
  const setCenters = useIslandDragStore((s) => s.setCenters);
  const narrow = useNarrow();
  const slots = narrow
    ? ISLAND_SLOTS.filter((s) => effectiveSlot(s, true) === s)
    : (ISLAND_SLOTS as IslandSlot[]);
  const boxes = useRef(new Map<IslandSlot, HTMLDivElement>());

  useLayoutEffect(() => {
    const measure = () => {
      const centers: Partial<Record<IslandSlot, { x: number; y: number }>> = {};
      for (const [s, el] of boxes.current) {
        const r = el.getBoundingClientRect();
        centers[s] = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
      setCenters(centers);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [setCenters, narrow]);

  return (
    <>
      <motion.div
        aria-hidden
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={SPRING.settle}
        className={cn(
          'pointer-events-none fixed inset-0 z-[68] grid bg-scrim/[0.06]',
          narrow ? 'grid-cols-1 grid-rows-2' : 'grid-cols-3 grid-rows-2',
        )}
      >
        {slots.map((s) => (
          <div
            key={s}
            className={cn(
              'relative m-1.5 grid place-items-center rounded-[28px] border border-dashed transition-[background-color,border-color] duration-200',
              target === s
                ? 'border-emphasis/50 bg-emphasis/10'
                : 'border-foreground/10 bg-transparent',
            )}
          >
            <AnimatePresence>
              {target === s ? (
                <motion.span
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0 }}
                  transition={SPRING.settle}
                  className="type-micro rounded-full bg-background/80 px-3 py-1 text-emphasis"
                >
                  {t(`toast.island.slots.${s}`)}
                </motion.span>
              ) : null}
            </AnimatePresence>
          </div>
        ))}
      </motion.div>
      {slots.map((s) => {
        const c = slotContainer(s);
        return (
          <div key={s} className={cn(c.className, 'z-[69]')} style={c.style} aria-hidden>
            <div
              ref={(el) => {
                if (el) boxes.current.set(s, el);
                else boxes.current.delete(s);
              }}
              style={{ width: size.w, height: size.h }}
            />
          </div>
        );
      })}
    </>
  );
}
