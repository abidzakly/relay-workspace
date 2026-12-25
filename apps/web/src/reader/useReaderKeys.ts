import { useEffect } from 'react';
import { reducedMotion } from './enhance';

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/** The nearest ancestor that scrolls, or null for the window. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight)
      return p;
  }
  return null;
}

/**
 * Reading keys: `j` / `k` move to the next / previous sheet (one `h2` section each), `t` opens the contents. Off while
 * typing, with a modifier held, or while a dialog is open.
 */
export function useReaderKeys({
  root,
  enabled,
  onContents,
}: {
  root: HTMLElement | null;
  enabled: boolean;
  onContents: () => void;
}) {
  useEffect(() => {
    if (!root || !enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (typing(e.target) || document.querySelector('[role="dialog"], [role="alertdialog"]'))
        return;
      const key = e.key.toLowerCase();
      if (key === 't') {
        e.preventDefault();
        onContents();
        return;
      }
      if (key !== 'j' && key !== 'k') return;
      const sheets = [...root.querySelectorAll<HTMLElement>('.reader-sheet')];
      if (!sheets.length) return;
      // The sheet the reader is in: the last one whose top has passed the top of the scrolling area (with a little
      // slack). The shell may scroll an element rather than the window.
      const edge = scrollerOf(root)?.getBoundingClientRect().top ?? 0;
      const tops = sheets.map((s) => s.getBoundingClientRect().top - edge);
      let at = tops.findLastIndex((top) => top <= 24);
      if (at < 0) at = -1;
      const dest =
        key === 'j'
          ? sheets[at + 1]
          : at >= 0 && tops[at]! < -8
            ? sheets[at]
            : sheets[Math.max(0, at - 1)];
      if (!dest) return;
      e.preventDefault();
      dest.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [root, enabled, onContents]);
}
