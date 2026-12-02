import { motion } from 'motion/react';
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';

export interface MrTab<T extends string> {
  id: T;
  label: string;
  /** Shown after the label, quieter (a count). */
  count?: number | string | undefined;
  /** Hidden from `lg` up (the content moves to the side rail there). */
  narrowOnly?: boolean;
}

export const mrTabId = (id: string) => `mr-tab-${id}`;
export const mrPanelId = (id: string) => `mr-panel-${id}`;

/**
 * The drawer's tabs: an ink underline slides to the chosen tab; arrows, Home and End move between them (WAI tabs).
 * The underline is measured, like Settings' tabs: the row scrolls sideways on a phone.
 */
export function MrTabs<T extends string>({
  tabs,
  active,
  onSelect,
  label,
  trailing,
}: {
  tabs: readonly MrTab<T>[];
  active: T;
  onSelect: (id: T) => void;
  label: string;
  /** Right of the tabs (the unresolved-thread navigator). */
  trailing?: ReactNode;
}) {
  const refs = useRef(new Map<T, HTMLButtonElement>());
  const [line, setLine] = useState<{ x: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const btn = refs.current.get(active);
    if (!btn) return;
    const row = btn.parentElement;
    const measure = () => {
      setLine(btn.offsetWidth ? { x: btn.offsetLeft + 8, width: btn.offsetWidth - 16 } : null);
      if (
        row &&
        (btn.offsetLeft < row.scrollLeft ||
          btn.offsetLeft + btn.offsetWidth > row.scrollLeft + row.clientWidth)
      )
        row.scrollTo({ left: btn.offsetLeft - 16 });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(btn);
    if (row) ro.observe(row);
    return () => ro.disconnect();
  }, [active]);

  const visible = () => tabs.filter((t) => refs.current.get(t.id)?.offsetParent !== null);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = visible();
    const i = list.findIndex((t) => t.id === active);
    const next =
      e.key === 'ArrowRight'
        ? list[(i + 1) % list.length]
        : e.key === 'ArrowLeft'
          ? list[(i - 1 + list.length) % list.length]
          : e.key === 'Home'
            ? list[0]
            : e.key === 'End'
              ? list[list.length - 1]
              : undefined;
    if (!next) return;
    e.preventDefault();
    onSelect(next.id);
    refs.current.get(next.id)?.focus();
  };

  return (
    <div className="flex min-w-0 items-center gap-2">
      <div
        role="tablist"
        aria-label={label}
        onKeyDown={onKeyDown}
        className="relative -mb-px flex min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]"
      >
        {tabs.map((t) => {
          const selected = t.id === active;
          return (
            <button
              key={t.id}
              ref={(el) => {
                if (el) refs.current.set(t.id, el);
                else refs.current.delete(t.id);
              }}
              id={mrTabId(t.id)}
              role="tab"
              type="button"
              aria-selected={selected}
              aria-controls={mrPanelId(t.id)}
              tabIndex={selected ? 0 : -1}
              onClick={() => onSelect(t.id)}
              className={cn(
                'relative flex h-10 shrink-0 items-center gap-1.5 px-2 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
                selected ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                t.narrowOnly && 'lg:hidden',
              )}
            >
              {t.label}
              {t.count !== undefined && (
                <span
                  className={cn(
                    'rounded-full px-1.5 font-mono text-2xs tabular-nums',
                    selected ? 'bg-foreground/10' : 'bg-muted',
                  )}
                >
                  {t.count}
                </span>
              )}
            </button>
          );
        })}
        {line && (
          <motion.span
            aria-hidden
            className="pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full bg-foreground"
            initial={false}
            animate={{ x: line.x, width: line.width }}
            transition={SPRING.settle}
          />
        )}
      </div>
      {trailing && <div className="shrink-0">{trailing}</div>}
    </div>
  );
}
