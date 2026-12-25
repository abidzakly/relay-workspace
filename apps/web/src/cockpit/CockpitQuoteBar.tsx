import { Check, Copy, MessageSquareQuote } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { toastCopied } from '@/components/toast';

const SETTLE_MS = 120;

export type PendingCockpitQuote = { text: string; turn: number };

function quoteRegion(node: Node | null): HTMLElement | null {
  if (!node) return null;
  const el = node instanceof Element ? node : node.parentElement;
  return el?.closest<HTMLElement>('[data-cockpit-quote="text"]') ?? null;
}

/**
 * Over agent replies in the Cockpit thread: copy the selection, or attach it as a quote above the composer (ChatGPT-style).
 */
export function CockpitQuoteBar({
  root,
  onQuote,
}: {
  root: HTMLElement | null;
  onQuote: (q: PendingCockpitQuote) => void;
}) {
  const { t } = useTranslation();
  const [range, setRange] = useState<Range | null>(null);
  const [turn, setTurn] = useState(1);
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
        const region = quoteRegion(r?.commonAncestorContainer ?? null);
        const inside =
          r &&
          root.contains(r.commonAncestorContainer) &&
          region &&
          !(
            r.commonAncestorContainer instanceof Element &&
            r.commonAncestorContainer.closest('input, textarea, button')
          );
        if (inside && sel!.toString().trim().length > 1) {
          const n = Number(region.dataset.cockpitTurn);
          setTurn(Number.isFinite(n) && n > 0 ? n : 1);
          setRange(r.cloneRange());
        } else {
          setRange(null);
        }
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
  const copyText = (kind: 'copy' | 'quote') => {
    const raw = text().trim();
    if (!raw) return;
    if (kind === 'quote') {
      onQuote({ text: raw, turn });
      window.getSelection()?.removeAllRanges();
      setRange(null);
      return;
    }
    void navigator.clipboard?.writeText(raw).then(() => {
      setDone(kind);
      toastCopied();
    });
  };

  return createPortal(
    <div
      ref={bar}
      role="toolbar"
      aria-label={t('cockpit.composer.quote.toolbar')}
      className="ra-chip fixed top-0 left-0 z-[60] flex items-center gap-0.5 rounded-full border border-hairline bg-popover/95 p-0.5 text-xs shadow-float backdrop-blur-md"
      style={{ visibility: 'hidden' }}
    >
      <BarButton
        icon={done === 'copy' ? Check : Copy}
        done={done === 'copy'}
        onClick={() => copyText('copy')}
      >
        {t('shell.reader.selection.copy')}
      </BarButton>
      <BarButton
        icon={done === 'quote' ? Check : MessageSquareQuote}
        done={done === 'quote'}
        onClick={() => copyText('quote')}
      >
        {t('cockpit.composer.quote.quote')}
      </BarButton>
    </div>,
    document.body,
  );
}

/** Preview line in the composer (not the full `>` payload). */
export function quotePreviewBody(text: string, max = 240): string {
  const one = text.replace(/\s+/g, ' ').trim();
  if (one.length <= max) return one;
  return `${one.slice(0, max - 1)}…`;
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
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-foreground/80 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
    >
      <Icon aria-hidden className={cn('size-3.5', done && 'text-moss')} />
      {children}
    </button>
  );
}
