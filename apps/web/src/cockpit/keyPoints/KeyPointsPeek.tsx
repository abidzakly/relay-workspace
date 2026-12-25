import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ClipboardList } from 'lucide-react';
import type { KeyPoint } from '@relay/shared';
import { Spinner } from '@/components/loading';
import { PointLine } from './KeyPointsPanel';
import { useKeyPointsView } from './keyPointsApi';

/**
 * A chat's key points over the sidebar, opened by holding its row. Picking one opens the chat at that point. Closes
 * on Escape, a press outside, or a scroll of the page.
 */
export function KeyPointsPeek({
  sessionId,
  name,
  anchor,
  onPick,
  onClose,
}: {
  sessionId: string;
  /** The chat's name (user content). */
  name: string;
  anchor: HTMLElement;
  onPick: (point: Pick<KeyPoint, 'turnFrom' | 'turnTo'>) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const view = useKeyPointsView(sessionId);
  const card = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({ visibility: 'hidden' });

  useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // Beside the row when there is room (a desk), else under it (a phone).
    const beside = r.right + 8 + w <= vw - 8;
    const left = beside ? r.right + 8 : Math.max(8, Math.min(r.left, vw - w - 8));
    const top = beside
      ? Math.max(8, Math.min(r.top - 8, vh - h - 8))
      : r.bottom + 6 + h <= vh - 8
        ? r.bottom + 6
        : Math.max(8, r.top - h - 6);
    setPos({ left, top });
  }, [anchor, view.data, view.isLoading]);

  useEffect(() => {
    card.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onDown = (e: PointerEvent) => {
      if (!card.current?.contains(e.target as Node)) onClose();
    };
    const onScroll = (e: Event) => {
      if (!card.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener('keydown', onKey);
    // Next tick: the press that opened it is still going up.
    const id = setTimeout(() => window.addEventListener('pointerdown', onDown), 0);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      clearTimeout(id);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [onClose]);

  const points = view.data?.points ?? [];
  const plans = [...(view.data?.plans ?? [])].reverse();
  return createPortal(
    <div
      ref={card}
      role="dialog"
      aria-label={t('chatView.keyPoints.peekTitle', { name })}
      tabIndex={-1}
      style={{ position: 'fixed', ...pos }}
      className="z-50 grid max-h-[min(60vh,28rem)] w-[min(20rem,calc(100vw-1rem))] grid-rows-[auto_minmax(0,1fr)] gap-1.5 rounded-xl border bg-popover p-2.5 text-popover-foreground shadow-lift outline-none"
    >
      <p className="truncate px-1 text-xs font-medium text-muted-foreground">{name}</p>
      <div className="overflow-y-auto [scrollbar-width:thin]">
        {plans.length > 0 && (
          <ol
            className="grid gap-0.5 border-b pb-1 mb-1"
            aria-label={t('chatView.keyPoints.plans.title')}
          >
            {plans.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => onPick(p)}
                  className="flex w-full min-w-0 items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <ClipboardList
                    className="mt-0.5 size-3.5 shrink-0 text-primary"
                    aria-label={t('chatView.keyPoints.plans.kind')}
                  />
                  <span className="min-w-0 flex-1 text-sm leading-snug">{p.title}</span>
                  <span className="shrink-0 text-2xs text-muted-foreground">
                    {t(`chatView.keyPoints.plans.status.${p.status}`)}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
        {view.isLoading ? (
          <p className="flex items-center gap-1.5 px-1 py-1 text-xs text-muted-foreground">
            <Spinner className="size-3" aria-hidden />
            {t('chatView.keyPoints.reading')}
          </p>
        ) : view.isError ? (
          <p className="px-1 py-1 text-xs text-destructive">{t('chatView.keyPoints.failed')}</p>
        ) : !view.data?.enabled ? (
          <p className="px-1 py-1 text-xs text-muted-foreground">
            {t('chatView.keyPoints.peekOff')}
          </p>
        ) : points.length === 0 ? (
          <p className="px-1 py-1 text-xs text-muted-foreground">
            {t('chatView.keyPoints.peekEmpty')}
          </p>
        ) : (
          <ol className="grid gap-0.5">
            {points.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => onPick(p)}
                  className="w-full rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <PointLine point={p} />
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>,
    document.body,
  );
}
