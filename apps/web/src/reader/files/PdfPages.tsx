import { Maximize2, Minus, Plus } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Skeleton, Spinner } from '@/components/loading';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { DocLoader } from './DocLoader';
import { loadPdfjs, openPdf } from './pdfjs';
import { reportLoad, useLoadProgress } from './progress';
import { useWidth } from './useWidth';

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3] as const;
/** Room beside each page inside the pane. */
const GUTTER = 32;

/**
 * A PDF in its own layout: each page drawn by pdf.js on a canvas, with its text laid over it (transparent) so it can be
 * selected, copied and quoted. Pages draw when they near the view and again after the pane is resized or zoomed.
 */
export function PdfPages({ id, data }: { id: string; data: ArrayBuffer }) {
  const { t } = useTranslation();
  const progress = useLoadProgress(id);
  /** Page sizes still being read after the first page shows: "Reading page 14 of 52". */
  const [reading, setReading] = useState<{ done: number; total: number } | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const width = useWidth(host);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = useState<{ w: number; h: number }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [current, setCurrent] = useState(1);

  useEffect(() => {
    let gone = false;
    let doc: PDFDocumentProxy | null = null;
    reportLoad(id, { stage: 'parse' });
    openPdf(data)
      .then(async (d) => {
        doc = d;
        const n = d.numPages;
        // The first page sizes the placeholders; the pages show while the rest are measured.
        const first = (await d.getPage(1)).getViewport({ scale: 1 });
        if (gone) return;
        const all = Array.from({ length: n }, () => ({ w: first.width, h: first.height }));
        setSizes([...all]);
        setPdf(d);
        reportLoad(id, { stage: 'layout' });
        for (let i = 2; i <= n; i++) {
          const vp = (await d.getPage(i)).getViewport({ scale: 1 });
          if (gone) return;
          all[i - 1] = { w: vp.width, h: vp.height };
          if (i % 12 === 0 || i === n) {
            setSizes([...all]);
            setReading(i === n ? null : { done: i, total: n });
          }
        }
      })
      .catch((e: unknown) => {
        if (gone) return;
        reportLoad(id, null);
        setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      gone = true;
      reportLoad(id, null);
      void doc?.loadingTask.destroy();
    };
  }, [id, data]);

  // The page most in view, for the "3 / 12" counter.
  useEffect(() => {
    const root = host.current;
    if (!root || !pdf) return;
    const seen = new Map<number, number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          seen.set(Number((e.target as HTMLElement).dataset.page), e.intersectionRatio);
        let best = 1;
        let ratio = -1;
        for (const [n, r] of seen)
          if (r > ratio) {
            best = n;
            ratio = r;
          }
        setCurrent(best);
      },
      { threshold: [0, 0.25, 0.5, 0.75, 1] },
    );
    for (const el of root.querySelectorAll('[data-page]')) io.observe(el);
    return () => io.disconnect();
  }, [pdf, sizes]);

  const fit = (w: number) => Math.max(0.2, (width - GUTTER) / w);
  const scaleOf = (w: number) => (zoom === 'fit' ? fit(w) : zoom);
  const step = (dir: 1 | -1) => {
    const now = scaleOf(sizes[current - 1]?.w ?? 600);
    const next =
      dir > 0
        ? ZOOMS.find((z) => z > now + 0.01)
        : [...ZOOMS].reverse().find((z) => z < now - 0.01);
    if (next) setZoom(next);
  };

  // One element throughout, so the width observer keeps watching it.
  return (
    <div ref={host} className="reader-pdf relative min-w-0">
      {error ? (
        <p className="p-6 text-sm text-destructive">
          {t('shell.reader.files.openFailed', { message: error })}
        </p>
      ) : !pdf || width === 0 ? (
        <DocLoader shape="pdf" progress={progress ?? { stage: 'parse' }} aspect={1 / 1.414} />
      ) : (
        body()
      )}
    </div>
  );

  // A plain call, not a component: a component defined here would remount every page on each render.
  function body() {
    if (!pdf) return null;
    return (
      <>
        <div className="sticky top-2 z-10 mx-auto mb-3 flex w-fit items-center gap-1 rounded-control border bg-card/95 px-1.5 py-1 font-mono text-micro text-muted-foreground shadow-float backdrop-blur">
          <span className="px-2 tabular-nums">
            {current} / {pdf.numPages}
          </span>
          <Button
            size="icon"
            variant="ghost"
            className="size-7"
            aria-label={t('shell.reader.files.zoomOut')}
            onClick={() => step(-1)}
          >
            <Minus className="size-3.5" />
          </Button>
          <span className="w-11 text-center tabular-nums">
            {Math.round(scaleOf(sizes[current - 1]?.w ?? 600) * 100)}%
          </span>
          <Button
            size="icon"
            variant="ghost"
            className="size-7"
            aria-label={t('shell.reader.files.zoomIn')}
            onClick={() => step(1)}
          >
            <Plus className="size-3.5" />
          </Button>
          <Button
            size="icon"
            variant={zoom === 'fit' ? 'secondary' : 'ghost'}
            className="size-7"
            aria-label={t('shell.reader.files.fitWidth')}
            title={t('shell.reader.files.fitWidth')}
            onClick={() => setZoom('fit')}
          >
            <Maximize2 className="size-3.5" />
          </Button>
          {reading && (
            <span
              className="flex items-center gap-1.5 border-l border-hairline pr-1 pl-2.5"
              role="status"
            >
              <Spinner className="size-3" />
              {t('shell.reader.loading.parsePages', reading)}
            </span>
          )}
        </div>
        <div className="grid justify-center gap-4 overflow-x-auto pb-16">
          {sizes.map((s, i) => (
            <PdfPage
              key={i}
              pdf={pdf}
              n={i + 1}
              size={s}
              scale={scaleOf(s.w)}
              onDrawn={i === 0 ? () => reportLoad(id, null) : undefined}
            />
          ))}
        </div>
      </>
    );
  }
}

function PdfPage({
  pdf,
  n,
  size,
  scale,
  onDrawn,
}: {
  pdf: PDFDocumentProxy;
  n: number;
  size: { w: number; h: number };
  scale: number;
  /** Called once, when the page first shows (page 1 ends the loader's "Drawing" step). */
  onDrawn?: () => void;
}) {
  // Until its first drawing the page shows ghost lines, then the drawing fades in over them.
  const [painted, setPainted] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  // Drawn at a settled scale: while a pane is dragged the last drawing stretches, then redraws sharp.
  const [drawn, setDrawn] = useState(scale);

  useEffect(() => {
    const id = window.setTimeout(() => setDrawn(scale), 160);
    return () => window.clearTimeout(id);
  }, [scale]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setNear(e?.isIntersecting ?? false), {
      rootMargin: '1200px 0px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    const tasks: { cancel: () => void }[] = [];
    void (async () => {
      const lib = await loadPdfjs();
      const page = await pdf.getPage(n);
      if (cancelled || !canvas.current || !text.current) return;
      const vp = page.getViewport({ scale: drawn });
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const c = canvas.current;
      c.width = Math.floor(vp.width * dpr);
      c.height = Math.floor(vp.height * dpr);
      const render = page.render({
        canvas: c,
        viewport: vp,
        ...(dpr !== 1 ? { transform: [dpr, 0, 0, dpr, 0, 0] } : {}),
      });
      tasks.push(render);
      const layer = text.current;
      layer.replaceChildren();
      layer.style.setProperty('--total-scale-factor', String(drawn));
      const tl = new lib.TextLayer({
        textContentSource: page.streamTextContent(),
        container: layer,
        viewport: vp,
      });
      tasks.push(tl);
      const ok = await render.promise.then(
        () => true,
        () => false,
      );
      if (ok && !cancelled) {
        setPainted(true);
        onDrawn?.();
      }
      await tl.render().catch(() => undefined);
    })();
    return () => {
      cancelled = true;
      for (const task of tasks) task.cancel();
    };
    // `onDrawn` is a fresh closure each render; the drawing must not restart for it.
  }, [near, pdf, n, drawn]);

  return (
    <div
      ref={box}
      data-page={n}
      className="relative overflow-hidden rounded-[2px] bg-white shadow-float"
      style={{ width: size.w * scale, height: size.h * scale }}
    >
      {!painted && (
        <div className="absolute inset-0 grid content-start gap-[3%] p-[9%]" aria-hidden>
          <Skeleton className="h-[2.2%] w-2/5 opacity-70" />
          {[94, 88, 96, 72, 0, 91, 86, 93, 64].map((w, i) =>
            w ? (
              <Skeleton key={i} className="h-[1.4%] opacity-50" style={{ width: `${w}%` }} />
            ) : (
              <span key={i} />
            ),
          )}
        </div>
      )}
      <canvas
        ref={canvas}
        className={cn(
          'absolute inset-0 size-full transition-opacity duration-300',
          painted ? 'opacity-100' : 'opacity-0',
        )}
      />
      <div
        ref={text}
        className="textLayer"
        style={{ transform: `scale(${scale / drawn})`, transformOrigin: '0 0' }}
      />
    </div>
  );
}
