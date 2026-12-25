import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';

/** Dragged closer than this to an edge, a pane folds away. */
export const SPLIT_FOLD = 0.12;

const read = (key: string) => {
  const raw = localStorage.getItem(key);
  const n = Number(raw);
  return raw !== null && Number.isFinite(n) && n >= 0 && n <= 1 ? n : 0.5;
};

/** True on screens wide enough for two panes side by side (md and up). */
export function useWide() {
  const query = '(min-width: 768px)';
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return wide;
}

/**
 * A two-pane split remembered in localStorage under `key`: 0..1 is the left pane's share, 0 / 1 = a pane folded away.
 * `handle` goes on the separator: drag it, arrow keys move it (Shift = bigger steps), Home / End fold a pane,
 * Enter or a double click evens the panes. `box` goes on the grid that holds both panes.
 */
export function useSplitRatio(key: string) {
  const box = useRef<HTMLDivElement>(null);
  const [ratio, setRatioState] = useState(() => read(key));
  const [dragging, setDragging] = useState(false);

  const setRatio = useCallback(
    (r: number) => {
      const next = r < SPLIT_FOLD ? 0 : r > 1 - SPLIT_FOLD ? 1 : Math.round(r * 1000) / 1000;
      setRatioState(next);
      try {
        localStorage.setItem(key, String(next));
      } catch {
        // Private mode: the split still works, it is just not remembered.
      }
    },
    [key],
  );

  const fromPointer = (e: PointerEvent<HTMLDivElement>) => {
    const rect = box.current?.getBoundingClientRect();
    if (rect && rect.width > 0) setRatio((e.clientX - rect.left) / rect.width);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.1 : 0.03;
    if (e.key === 'ArrowLeft') setRatio(Math.max(0, (ratio || SPLIT_FOLD) - step));
    else if (e.key === 'ArrowRight')
      setRatio(Math.min(1, (ratio === 1 ? 1 - SPLIT_FOLD : ratio) + step));
    else if (e.key === 'Home') setRatio(0);
    else if (e.key === 'End') setRatio(1);
    else if (e.key === 'Enter') setRatio(0.5);
    else return;
    e.preventDefault();
  };

  const handle: HTMLAttributes<HTMLDivElement> & { 'data-dragging'?: true } = {
    role: 'separator',
    'aria-orientation': 'vertical',
    'aria-valuemin': 0,
    'aria-valuemax': 100,
    'aria-valuenow': Math.round(ratio * 100),
    tabIndex: 0,
    className: 'reader-split-handle',
    ...(dragging ? { 'data-dragging': true as const } : {}),
    onPointerDown: (e) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragging(true);
    },
    onPointerMove: (e) => {
      if (dragging) fromPointer(e);
    },
    onPointerUp: (e) => {
      e.currentTarget.releasePointerCapture(e.pointerId);
      setDragging(false);
    },
    onDoubleClick: () => setRatio(0.5),
    onKeyDown,
  };

  /** `gridTemplateColumns` for `[left] [handle] [right]`. */
  const columns = `minmax(0, ${ratio}fr) 0.75rem minmax(0, ${1 - ratio}fr)`;
  return { box, ratio, setRatio, dragging, handle, columns };
}
