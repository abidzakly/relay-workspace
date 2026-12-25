import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';

/** How long a press must be held. */
export const HOLD_MS = 450;
/** Moving further than this cancels the hold (it is a drag or a scroll). */
const SLOP_PX = 6;

/**
 * Press and hold (mouse, pen or touch) without moving: `onHold` runs after `HOLD_MS`. A quick press stays a click;
 * the click that ends a hold is swallowed, and so is the touch's own context menu right after it. `holding` is true
 * while the press is under way (for a progress fill).
 */
export function useLongPress(onHold: (el: HTMLElement) => void, disabled = false) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const firedAt = useRef(0);
  const holdRef = useRef(onHold);
  holdRef.current = onHold;

  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
    setHolding(false);
  }, []);
  useEffect(() => cancel, [cancel]);

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (disabled || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const el = e.currentTarget;
    start.current = { x: e.clientX, y: e.clientY };
    setHolding(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      start.current = null;
      setHolding(false);
      firedAt.current = Date.now();
      holdRef.current(el);
    }, HOLD_MS);
  };
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const s = start.current;
    if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > SLOP_PX) cancel();
  };
  /** True right after a hold: the click or context menu it brings is not a real one. */
  const justHeld = () => Date.now() - firedAt.current < 800;

  return {
    holding,
    justHeld,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: cancel,
      onPointerLeave: cancel,
      onPointerCancel: cancel,
    },
  };
}
