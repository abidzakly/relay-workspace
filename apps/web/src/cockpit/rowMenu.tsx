import { MoreHorizontal } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { FADE_RISE } from '@/lib/motion/patterns';
import { cn } from '@/lib/utils';

/**
 * The row menus of the Cockpit and the agent bubble: a "…" button (`RowMenu`) and the same menu at the pointer on a
 * right-click (`useContextMenu` + `ContextMenu`). Both are drawn on the page's top layer so a scrolling list does not
 * clip them.
 */

export interface MenuItem {
  key: string;
  label: string;
  run: () => void | Promise<void>;
  danger?: boolean;
  heading?: boolean;
  indent?: boolean;
}

const WIDTH = 208;
const MARGIN = 8;

type Pos = { top?: number; bottom?: number; left: number };

/** The menu panel itself; closes on a click outside, Esc or a resize. */
function MenuPanel({
  label,
  items,
  pos,
  keep,
  onClose,
  focusFirst,
}: {
  label: string;
  items: readonly MenuItem[];
  pos: Pos | null;
  /** A click on it does not count as outside (the "…" button toggles on its own). */
  keep?: RefObject<HTMLElement | null>;
  onClose: (refocus: boolean) => void;
  /** Opened from the keyboard or a right-click: the first item takes the focus, so arrows and Enter work. */
  focusFirst?: boolean;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const open = pos !== null;

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !keep?.current?.contains(t)) onClose(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose(true);
      }
    };
    const resize = () => onClose(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', esc);
      window.removeEventListener('resize', resize);
    };
  }, [open, onClose, keep]);

  useEffect(() => {
    if (!open || !focusFirst) return;
    const id = requestAnimationFrame(() =>
      menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus(),
    );
    return () => cancelAnimationFrame(id);
  }, [open, focusFirst]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
    if (all.length === 0) return;
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === 'ArrowDown' ? at + 1 : at - 1;
    all[(next + all.length) % all.length]?.focus();
  };

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          ref={menu}
          role="menu"
          aria-label={label}
          data-floating-menu=""
          variants={FADE_RISE}
          initial="hidden"
          animate="shown"
          exit="gone"
          style={pos}
          onKeyDown={onKeyDown}
          onContextMenu={(e) => e.preventDefault()}
          className="fixed z-[60] grid w-52 gap-0.5 rounded-sheet border border-hairline bg-popover p-1 shadow-float"
        >
          {items.map((it) =>
            it.heading ? (
              <p key={it.key} className="px-2.5 pt-1.5 pb-0.5 text-2xs text-muted-foreground">
                {it.label}
              </p>
            ) : (
              <button
                key={it.key}
                type="button"
                role="menuitem"
                onClick={() => {
                  onClose(false);
                  void it.run();
                }}
                className={cn(
                  'truncate rounded-control px-2.5 py-1.5 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none',
                  it.danger ? 'text-destructive' : 'text-foreground',
                  it.indent && 'pl-5',
                )}
              >
                {it.label}
              </button>
            ),
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/** Where a menu opened at a point goes: below and right of it, kept inside the window. */
function posAt(x: number, y: number, count: number): Pos {
  const left = Math.max(MARGIN, Math.min(x, window.innerWidth - WIDTH - MARGIN));
  // A rough height (rows of 32px) so a menu near the bottom opens upwards instead of off-screen.
  const height = count * 32 + 8;
  return y + height + MARGIN > window.innerHeight
    ? { bottom: Math.max(MARGIN, window.innerHeight - y), left }
    : { top: y, left };
}

/**
 * A "…" menu button. `trigger` replaces the "…" icon (a worded button); `up` opens it above the trigger (a bar at the
 * bottom of the sidebar).
 */
export function RowMenu({
  label,
  items,
  className,
  trigger: face,
  up = false,
}: {
  label: string;
  items: MenuItem[];
  className?: string;
  trigger?: ReactNode;
  up?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<Pos | null>(null);

  useLayoutEffect(() => {
    if (!open || !trigger.current) {
      setPos(null);
      return;
    }
    const r = trigger.current.getBoundingClientRect();
    const left = up
      ? Math.max(MARGIN, Math.min(r.left, window.innerWidth - WIDTH - MARGIN))
      : Math.max(MARGIN, Math.min(r.right - WIDTH, window.innerWidth - WIDTH - MARGIN));
    setPos(up ? { bottom: window.innerHeight - r.top + 4, left } : { top: r.bottom + 4, left });
  }, [open, up]);

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }, []);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        onContextMenu={(e) => {
          // A right-click on the "…" itself opens its own menu, not the row's.
          e.preventDefault();
          e.stopPropagation();
          setOpen(true);
        }}
        className={cn(
          'shrink-0 rounded-control text-muted-foreground transition-colors hover:bg-card/70 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          face
            ? 'inline-flex h-7 items-center gap-1 px-2 text-xs'
            : 'grid size-7 place-items-center',
          open && 'opacity-100',
          className,
        )}
      >
        {face ?? <MoreHorizontal className="size-3.5" aria-hidden />}
      </button>
      <MenuPanel label={label} items={items} pos={pos} keep={trigger} onClose={close} />
    </>
  );
}

export interface ContextMenuState {
  /** Where the menu opens, or null while closed. */
  at: { x: number; y: number } | null;
  /** Put on the row: a right-click (or the keyboard's menu key) opens the menu there. */
  onContextMenu: (e: ReactMouseEvent<HTMLElement>) => void;
  close: () => void;
}

/** A right-click menu for one row; render `<ContextMenu state={…} />` beside the row. */
export function useContextMenu(): ContextMenuState {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const onContextMenu = useCallback((e: ReactMouseEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    // The keyboard's menu key (Shift+F10) fires at 0,0: open under the row instead.
    if (e.clientX === 0 && e.clientY === 0) {
      const r = e.currentTarget.getBoundingClientRect();
      setAt({ x: r.left + 8, y: r.bottom + 4 });
      return;
    }
    setAt({ x: e.clientX, y: e.clientY });
  }, []);
  const close = useCallback(() => setAt(null), []);
  return { at, onContextMenu, close };
}

/** The menu a right-click opened, at the pointer. Nothing shows while `items` is empty. */
export function ContextMenu({
  state,
  label,
  items,
}: {
  state: ContextMenuState;
  label: string;
  items: readonly MenuItem[];
}) {
  const { at, close } = state;
  const pos = at && items.length > 0 ? posAt(at.x, at.y, items.length) : null;
  const onClose = useCallback(() => close(), [close]);
  return <MenuPanel label={label} items={items} pos={pos} onClose={onClose} focusFirst />;
}
