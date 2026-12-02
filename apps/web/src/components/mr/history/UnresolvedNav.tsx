import { ChevronDown, ChevronUp, CircleCheck, MessageSquareWarning } from 'lucide-react';
import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { Discussion } from '@relay/shared';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';
import './history.css';

const isOpen = (t: Discussion) => t.resolvable && !t.resolved;

/** True when focus is in a text field: n / p are letters there, not shortcuts. */
function typing(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
}

/**
 * "2 unresolved threads ▲ ▼", like GitLab's. Each press scrolls to the next / previous open thread (wrapping) and rings
 * it briefly. `n` / `p` do the same while the drawer has focus. `onReveal` runs first so a filtered feed shows it.
 */
export function UnresolvedNav({
  threads,
  onReveal,
}: {
  threads: readonly Discussion[];
  onReveal?: () => void;
}) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const open = threads.filter(isOpen);
  const ids = open.map((d) => d.id);
  const at = useRef(-1);
  const key = ids.join('|');
  // Read at press time: `ids` is a new array every render, the threads behind it rarely change.
  const idsRef = useRef(ids);
  idsRef.current = ids;

  const jump = useCallback(
    (dir: 1 | -1) => {
      const ids = idsRef.current;
      if (ids.length === 0) return;
      onReveal?.();
      at.current = (at.current + dir + ids.length) % ids.length;
      const id = ids[at.current]!;
      // A frame for the feed to show the thread when the reveal changed its filter.
      requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(`[data-thread-id="${CSS.escape(id)}"]`);
        if (!el) return;
        el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
        el.classList.remove('mr-thread-flash');
        void el.offsetWidth;
        el.classList.add('mr-thread-flash');
        window.setTimeout(() => el.classList.remove('mr-thread-flash'), 1500);
      });
    },
    [onReveal, reduced],
  );

  useEffect(() => {
    at.current = -1;
  }, [key]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(document.activeElement)) return;
      if (e.key === 'n') jump(1);
      else if (e.key === 'p') jump(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [jump]);

  if (threads.every((d) => !d.resolvable)) return null;
  const btn =
    'inline-flex size-7 items-center justify-center rounded-control text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40';
  return (
    <span
      className={cn(
        'inline-flex h-8 items-center gap-1 rounded-lg border pl-2 text-xs font-medium',
        open.length > 0 ? 'border-warning/50 bg-warning/10 text-foreground' : 'border-hairline',
      )}
    >
      {open.length > 0 ? (
        <MessageSquareWarning aria-hidden className="size-3.5 text-warning" />
      ) : (
        <CircleCheck aria-hidden className="size-3.5 text-success" />
      )}
      <span aria-live="polite" className={cn(open.length === 0 && 'pr-2')}>
        {open.length > 0
          ? t('mrDetail.unresolved.count', { count: open.length })
          : t('mrDetail.unresolved.none')}
      </span>
      {open.length > 0 && (
        <span className="flex items-center pr-0.5">
          <button
            type="button"
            className={btn}
            onClick={() => jump(-1)}
            aria-label={t('mrDetail.unresolved.prev')}
            title={t('mrDetail.unresolved.prev')}
          >
            <ChevronUp aria-hidden className="size-4" />
          </button>
          <button
            type="button"
            className={btn}
            onClick={() => jump(1)}
            aria-label={t('mrDetail.unresolved.next')}
            title={t('mrDetail.unresolved.next')}
          >
            <ChevronDown aria-hidden className="size-4" />
          </button>
        </span>
      )}
    </span>
  );
}
