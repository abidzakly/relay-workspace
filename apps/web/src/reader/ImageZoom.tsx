import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { reducedMotion } from './enhance';

export interface ZoomFrom {
  src: string;
  alt: string;
  /** Where the image sat on the page, so it can grow out of that spot and shrink back into it. */
  rect: DOMRect;
}

const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

/** The transform that puts the full-size image `to` exactly over the page image `from`. */
function fromTransform(from: DOMRect, to: DOMRect) {
  const sx = from.width / to.width;
  const sy = from.height / to.height;
  const dx = from.left + from.width / 2 - (to.left + to.width / 2);
  const dy = from.top + from.height / 2 - (to.top + to.height / 2);
  return `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
}

/** A Reader image, enlarged over a dimmed page. Grows from its place on the page; Esc, a click or scrolling closes it. */
export function ImageZoom({ from, onClose }: { from: ZoomFrom; onClose: () => void }) {
  const { t } = useTranslation();
  const img = useRef<HTMLImageElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const [closing, setClosing] = useState(false);
  const [ready, setReady] = useState(false);

  const animate = (out: boolean) => {
    const el = img.current;
    const bg = backdrop.current;
    if (!el || !bg || reducedMotion()) return Promise.resolve();
    const frames = [
      { transform: fromTransform(from.rect, el.getBoundingClientRect()) },
      { transform: 'none' },
    ];
    const opts = { duration: out ? 200 : 320, easing: EASE, fill: 'forwards' as const };
    bg.animate([{ opacity: 0 }, { opacity: 1 }], {
      ...opts,
      direction: out ? 'reverse' : 'normal',
    });
    return el
      .animate(out ? [...frames].reverse() : frames, opts)
      .finished.then(() => undefined)
      .catch(() => undefined);
  };

  const close = () => {
    if (closing) return;
    setClosing(true);
    void animate(true).then(onClose);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    const onScroll = () => close();
    window.addEventListener('keydown', onKey);
    window.addEventListener('wheel', onScroll, { passive: true });
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('wheel', onScroll);
    };
  });

  return createPortal(
    <button
      type="button"
      aria-label={t('shell.reader.actions.closeImage')}
      onClick={close}
      className="fixed inset-0 z-[80] grid cursor-zoom-out place-items-center p-6 sm:p-12"
    >
      <div
        ref={backdrop}
        aria-hidden
        className="absolute inset-0 bg-background/85 backdrop-blur-sm"
      />
      <img
        ref={img}
        src={from.src}
        alt={from.alt}
        onLoad={() => {
          setReady(true);
          void animate(false);
        }}
        style={{ opacity: ready ? 1 : 0 }}
        className="relative max-h-full max-w-full origin-center rounded-surface object-contain shadow-float"
      />
    </button>,
    document.body,
  );
}
