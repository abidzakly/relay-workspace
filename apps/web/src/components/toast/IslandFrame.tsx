import { AnimatePresence, motion, useDragControls, type PanInfo } from 'motion/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { useCoarsePointer, useNarrow, useReducedMotion } from '@/workspace/useMedia';
import { vibrate } from '@/lib/haptics';
import { playSound } from '@/lib/sound/engine';
import { useIslandDragStore, useIslandStore, type IslandPlacement } from './island';
import {
  colOf,
  effectiveSlot,
  moveSlot,
  nearestSlot,
  nearestSlotTo,
  rowOf,
  type IslandSlot,
} from './islandSlots';

/**
 * The movable part of the island, shared by the meeting alert and the toast Island. Only the grip starts a move (the
 * island's own clicks and swipes stay as they were). While it moves, `DropTargets` shows where it would land: the slot
 * whose resting centre is nearest the island's centre, with a tick each time that changes. On release it springs
 * there. The grip also takes arrow keys (move between slots), Home and a double-click (back to the top centre).
 */
export function IslandFrame({
  placement,
  active,
  children,
}: {
  placement: IslandPlacement;
  /** Something is on the island: the grip only shows then. */
  active: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const controls = useDragControls();
  const setSlot = useIslandStore((s) => s.setSlot);
  const reset = useIslandStore((s) => s.reset);
  const hintSeen = useIslandStore((s) => s.hintSeen);
  const setHintSeen = useIslandStore((s) => s.setHintSeen);
  const coarse = useCoarsePointer();
  const narrow = useNarrow();
  const reduced = useReducedMotion();
  const [hover, setHoverState] = useState(false);
  const linger = useRef<number | undefined>(undefined);
  // The grip stays a moment after the pointer leaves, so reaching for it never makes it vanish.
  const setHover = (on: boolean) => {
    window.clearTimeout(linger.current);
    if (on) setHoverState(true);
    else linger.current = window.setTimeout(() => setHoverState(false), 450);
  };
  useEffect(() => () => window.clearTimeout(linger.current), []);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useIslandDragStore.getState;
  const [dragging, setDragging] = useState(false);
  const [focused, setFocused] = useState(false);
  const { mode, slot, col } = placement;

  // The first time an island shows in this browser, the grip says what it is, once.
  const hint = active && !hintSeen;
  useEffect(() => {
    if (!hint) return;
    const id = window.setTimeout(setHintSeen, 4500);
    return () => window.clearTimeout(id);
  }, [hint, setHintSeen]);

  /** On a phone only the row is chosen: the desktop column is kept for when the window is wide again. */
  const place = (next: IslandSlot) =>
    setSlot(mode, narrow ? (`${rowOf(next)}-${colOf(slot)}` as IslandSlot) : next);

  /** Where a drop would land now: nearest slot centre to the island's centre (the pointer's zone as a fallback). */
  const targetNow = (e: PointerEvent, info: PanInfo): IslandSlot => {
    const r = frame.current?.getBoundingClientRect();
    const c = r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
    const near = c ? nearestSlotTo(c, useIslandDragStore.getState().centers) : null;
    if (near) return near;
    const x = 'clientX' in e ? e.clientX : info.point.x - window.scrollX;
    const y = 'clientY' in e ? e.clientY : info.point.y - window.scrollY;
    return effectiveSlot(nearestSlot(x, y, window.innerWidth, window.innerHeight), narrow);
  };

  const onDrag = (e: PointerEvent, info: PanInfo) => {
    const next = targetNow(e, info);
    if (next !== useIslandDragStore.getState().target) {
      drag().setTarget(next);
      playSound('tick');
      vibrate('tick');
    }
  };

  const onDragEnd = (e: PointerEvent, info: PanInfo) => {
    setDragging(false);
    const next = targetNow(e, info);
    drag().end();
    place(next);
    playSound('pop');
    vibrate('pop');
  };

  const beginDrag = () => {
    const r = frame.current?.firstElementChild?.getBoundingClientRect();
    drag().start(
      { w: r?.width ?? 200, h: r?.height ?? 38, round: (r?.height ?? 38) < 60 },
      placement.shown,
    );
  };

  // The grip sits on the side that faces the centre of the screen.
  const gripRight = col === 'left';
  const shown = active && (hover || dragging || focused || coarse || hint);

  return (
    <motion.div
      ref={frame}
      layout
      drag={!reduced}
      dragControls={controls}
      dragListener={false}
      dragMomentum={false}
      dragSnapToOrigin
      dragElastic={0.2}
      onDragStart={beginDrag}
      onDrag={onDrag}
      onDragEnd={onDragEnd}
      transition={SPRING.settle}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      className={cn('relative', dragging && 'z-10')}
    >
      {children}
      {active ? (
        <div
          // The gap between island and grip is part of the hit area, so the pointer never "leaves" on its way over.
          className={cn(
            'pointer-events-auto absolute inset-y-0 flex items-center gap-1.5',
            gripRight ? 'left-full flex-row pl-1.5' : 'right-full flex-row-reverse pr-1.5',
          )}
        >
          <motion.button
            type="button"
            aria-label={t('toast.island.grip')}
            title={t('toast.island.tooltip')}
            onPointerDown={(e) => {
              if (reduced) return;
              setDragging(true);
              controls.start(e);
            }}
            onPointerUp={() => setDragging(false)}
            onDoubleClick={() => reset(mode)}
            onFocus={(e) => setFocused(e.currentTarget.matches(':focus-visible'))}
            onBlur={() => setFocused(false)}
            onKeyDown={(e) => {
              const next = moveSlot(slot, e.key);
              if (!next) return;
              e.preventDefault();
              place(next);
            }}
            initial={false}
            animate={{
              opacity: shown ? 1 : 0,
              scale: shown ? 1 : 0.8,
              boxShadow: hint
                ? '0 0 0 4px color-mix(in oklch, var(--emphasis) 30%, transparent)'
                : '0 0 0 0px transparent',
            }}
            transition={SPRING.settle}
            style={{ touchAction: 'none' }}
            className={cn(
              'glass',
              'pointer-events-auto relative grid h-8 w-5 cursor-grab place-items-center rounded-full text-muted-foreground',
              'hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:cursor-grabbing',
            )}
          >
            <svg viewBox="0 0 8 14" className="h-3.5 w-2" aria-hidden>
              {[2, 7, 12].flatMap((cy) =>
                [2, 6].map((cx) => (
                  <circle key={`${cx}:${cy}`} cx={cx} cy={cy} r="1.1" fill="currentColor" />
                )),
              )}
            </svg>
          </motion.button>
          <AnimatePresence>
            {hint ? (
              <motion.span
                initial={{ opacity: 0, x: gripRight ? -6 : 6 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0 }}
                transition={SPRING.settle}
                className={cn(
                  'glass',
                  'pointer-events-none relative rounded-full px-2.5 py-1 text-xs whitespace-nowrap text-foreground',
                )}
              >
                {t('toast.island.hint')}
              </motion.span>
            ) : null}
          </AnimatePresence>
        </div>
      ) : null}
    </motion.div>
  );
}
