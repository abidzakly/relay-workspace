import { Check, Copy, MessageSquareQuote, Sparkles } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { stashPendingDraft } from '@/lib/pendingDraft';
import { cn } from '@/lib/utils';
import { toastCopied } from '@/components/toast';

const SETTLE_MS = 120;

/** The heading the selection sits under, for the quote's source line. */
function sectionOf(root: HTMLElement, node: Node): HTMLElement | null {
  let found: HTMLElement | null = null;
  for (const h of root.querySelectorAll<HTMLElement>('h1[id], h2[id], h3[id]')) {
    if (h.contains(node) || h.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)
      found = h;
    else break;
  }
  return found;
}

/** The selection as a Markdown quote, with where it came from. */
function quoteOf(text: string, title: string, section: HTMLElement | null, docId: string) {
  const body = text
    .trim()
    .split('\n')
    .map((l) => `> ${l}`.trimEnd())
    .join('\n');
  const where = section ? `${title} › ${section.textContent?.trim() ?? ''}` : title;
  const url = `${location.origin}${location.pathname}?doc=${encodeURIComponent(docId)}${section ? `#${encodeURIComponent(section.id)}` : ''}`;
  return `${body}\n\n— [${where}](${url})`;
}

/**
 * A small bar over text selected in the Reader: copy it, copy it as a quote with its source, or ask Claude about it in
 * the Cockpit. Appears once the selection settles, follows it while the page scrolls, and goes with it.
 */
export function SelectionBar({
  root,
  docId,
  title,
}: {
  root: HTMLElement | null;
  docId: string;
  title: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [range, setRange] = useState<Range | null>(null);
  const [done, setDone] = useState<'copy' | 'quote' | null>(null);
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!root) return;
    let timer: number | undefined;
    let pressing = false;
    const read = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const sel = window.getSelection();
        const r = sel && sel.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
        const inside =
          r &&
          root.contains(r.commonAncestorContainer) &&
          !(
            r.commonAncestorContainer instanceof Element &&
            r.commonAncestorContainer.closest('input, textarea')
          );
        setRange(inside && sel!.toString().trim().length > 1 ? r.cloneRange() : null);
        setDone(null);
      }, SETTLE_MS);
    };
    const onDown = (e: PointerEvent) => {
      if (bar.current?.contains(e.target as Node)) return;
      pressing = true;
      setRange(null);
    };
    const onUp = () => {
      pressing = false;
      read();
    };
    const onChange = () => {
      if (pressing) return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) setRange(null);
      else read();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setRange(null);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('selectionchange', onChange);
    document.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('selectionchange', onChange);
      document.removeEventListener('keydown', onKey);
    };
  }, [root]);

  // Above the selection, below when there is no room; follows it on scroll.
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el || !range) return;
    let frame = 0;
    const place = () => {
      const r = range.getBoundingClientRect();
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      let top = r.top - h - 8;
      if (top < 8) top = r.bottom + 8;
      const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
      el.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
      el.style.visibility = r.bottom < 0 || r.top > window.innerHeight ? 'hidden' : 'visible';
    };
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    place();
    window.addEventListener('scroll', update, { passive: true, capture: true });
    window.addEventListener('resize', update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', update, { capture: true });
      window.removeEventListener('resize', update);
    };
  }, [range]);

  if (!range || !root) return null;
  const text = () => window.getSelection()?.toString() || range.toString();
  const quote = () => quoteOf(text(), title, sectionOf(root, range.startContainer), docId);
  const copy = (kind: 'copy' | 'quote') =>
    void navigator.clipboard?.writeText(kind === 'copy' ? text() : quote()).then(() => {
      setDone(kind);
      toastCopied();
    });

  return createPortal(
    <div
      ref={bar}
      role="toolbar"
      aria-label={t('shell.reader.selection.label')}
      className="ra-chip fixed top-0 left-0 z-[60] flex items-center gap-0.5 rounded-full border border-hairline bg-popover/95 p-0.5 text-xs shadow-float backdrop-blur-md"
      style={{ visibility: 'hidden' }}
    >
      <BarButton
        icon={done === 'copy' ? Check : Copy}
        done={done === 'copy'}
        onClick={() => copy('copy')}
      >
        {t('shell.reader.selection.copy')}
      </BarButton>
      <BarButton
        icon={done === 'quote' ? Check : MessageSquareQuote}
        done={done === 'quote'}
        onClick={() => copy('quote')}
      >
        {t('shell.reader.selection.quote')}
      </BarButton>
      <BarButton
        icon={Sparkles}
        title={t('shell.reader.selection.askHint')}
        onClick={() => {
          stashPendingDraft(`${quote()}\n\n`);
          void navigate('/cockpit');
        }}
      >
        {t('shell.reader.selection.ask')}
      </BarButton>
    </div>,
    document.body,
  );
}

function BarButton({
  icon: Icon,
  done,
  title,
  onClick,
  children,
}: {
  icon: typeof Copy;
  done?: boolean;
  title?: string;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      title={title ?? children}
      // Keep the selection: a mousedown on a button would otherwise clear it.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-foreground/80 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
    >
      <Icon aria-hidden className={cn('size-3.5', done && 'text-moss')} />
      {children}
    </button>
  );
}
