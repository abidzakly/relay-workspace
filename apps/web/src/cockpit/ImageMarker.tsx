import { MoveUpRight, Pencil, Square, Undo2, X, type LucideIcon } from 'lucide-react';
import { useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import {
  MARK_COLORS,
  MARK_HEX,
  MARK_TOOLS,
  markBounds,
  type Mark,
  type MarkColor,
  type MarkTool,
} from './marks';

const TOOL_ICON: Record<MarkTool, LucideIcon> = { box: Square, arrow: MoveUpRight, pen: Pencil };

/** A stroke shorter than this (0..1 of the image) is a slip of the hand, not a mark. */
const MIN_SIZE = 0.01;

/**
 * An image to draw marks on: box, arrow or pen, in four colours. Each finished shape is one mark with its own name,
 * listed beside the image where it can be removed. Points are kept as 0..1 of the image, so any size draws the same.
 */
export function ImageMarker({
  src,
  alt,
  marks,
  onChange,
  nextId,
}: {
  src: string;
  alt: string;
  marks: readonly Mark[];
  onChange: (marks: Mark[]) => void;
  /** The name for a new mark of this colour, unique in the whole message. */
  nextId: (color: MarkColor) => string;
}) {
  const { t } = useTranslation();
  const [tool, setTool] = useState<MarkTool>('box');
  const [color, setColor] = useState<MarkColor>('red');
  const [draft, setDraft] = useState<Mark | null>(null);
  const surface = useRef<HTMLDivElement>(null);

  const at = (e: PointerEvent): [number, number] => {
    const r = surface.current!.getBoundingClientRect();
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = at(e);
    setDraft({ id: nextId(color), color, tool, points: [p, p] });
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!draft) return;
    const p = at(e);
    setDraft({
      ...draft,
      points: draft.tool === 'pen' ? [...draft.points, p] : [draft.points[0]!, p],
    });
  };
  const up = () => {
    if (!draft) return;
    const b = markBounds(draft);
    if (Math.max(b.x1 - b.x0, b.y1 - b.y0) >= MIN_SIZE) onChange([...marks, draft]);
    setDraft(null);
  };

  const shown = draft ? [...marks, draft] : marks;

  return (
    <div className="grid gap-3 md:grid-cols-[1fr_14rem]">
      <div className="grid min-w-0 gap-2">
        <div
          role="toolbar"
          aria-label={t('cockpit.marks.tools')}
          className="flex flex-wrap items-center gap-1"
        >
          {MARK_TOOLS.map((k) => {
            const Icon = TOOL_ICON[k];
            return (
              <button
                key={k}
                type="button"
                aria-pressed={tool === k}
                onClick={() => setTool(k)}
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-control px-2.5 text-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  tool === k
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                <Icon className="size-3.5" aria-hidden />
                {t(`cockpit.marks.tool.${k}`)}
              </button>
            );
          })}
          <span aria-hidden className="mx-1 h-5 w-px bg-hairline" />
          {MARK_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={color === c}
              aria-label={t(`cockpit.marks.color.${c}`)}
              title={t(`cockpit.marks.color.${c}`)}
              onClick={() => setColor(c)}
              className={cn(
                'grid size-8 place-items-center rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                color === c && 'ring-2 ring-foreground/60',
              )}
            >
              <span
                aria-hidden
                className="size-4 rounded-full"
                style={{ background: MARK_HEX[c] }}
              />
            </button>
          ))}
          <span aria-hidden className="mx-1 h-5 w-px bg-hairline" />
          <button
            type="button"
            onClick={() => onChange(marks.slice(0, -1))}
            disabled={marks.length === 0}
            className="inline-flex h-8 items-center gap-1.5 rounded-control px-2.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-40"
          >
            <Undo2 className="size-3.5" aria-hidden />
            {t('cockpit.marks.undo')}
          </button>
        </div>
        <div className="grid place-items-center overflow-auto rounded-surface bg-muted/40 p-2">
          <div
            ref={surface}
            className="relative inline-block cursor-crosshair touch-none select-none"
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={() => setDraft(null)}
          >
            <img
              src={src}
              alt={alt}
              draggable={false}
              className="block max-h-[65dvh] w-auto max-w-full object-contain"
            />
            <MarkLayer marks={shown} />
          </div>
        </div>
        <p className="text-2xs text-muted-foreground">{t('cockpit.marks.hint')}</p>
      </div>
      <div className="grid content-start gap-1">
        <h3 className="text-xs font-medium text-foreground">{t('cockpit.marks.list')}</h3>
        {marks.length === 0 ? (
          <p className="text-2xs text-muted-foreground">{t('cockpit.marks.none')}</p>
        ) : (
          <ul className="grid gap-1">
            {marks.map((m) => (
              <li key={m.id} className="flex items-center gap-2 text-xs">
                <span
                  aria-hidden
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ background: MARK_HEX[m.color] }}
                />
                <span className="min-w-0 flex-1 truncate font-mono">@{m.id}</span>
                <span className="shrink-0 text-2xs text-muted-foreground">
                  {t(`cockpit.marks.tool.${m.tool}`)}
                </span>
                <button
                  type="button"
                  aria-label={t('cockpit.marks.remove', { name: m.id })}
                  onClick={() => onChange(marks.filter((x) => x.id !== m.id))}
                  className="rounded-control p-1 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <X className="size-3" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** The marks over an image of any size: shapes in a 0..1 SVG, labels as small tags at each mark's corner. */
export function MarkLayer({ marks }: { marks: readonly Mark[] }) {
  return (
    <>
      <svg
        aria-hidden
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 size-full"
      >
        <defs>
          {MARK_COLORS.map((c) => (
            <marker
              key={c}
              id={`mark-head-${c}`}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              // In image units (the 0..1 box), not stroke widths: a stroke that does not scale would blow the head up.
              markerUnits="userSpaceOnUse"
              markerWidth="0.035"
              markerHeight="0.035"
              orient="auto-start-reverse"
            >
              <path d="M0 0 L10 5 L0 10 z" fill={MARK_HEX[c]} />
            </marker>
          ))}
        </defs>
        {marks.map((m) => {
          const common = {
            stroke: MARK_HEX[m.color],
            strokeWidth: 3,
            fill: 'none',
            vectorEffect: 'non-scaling-stroke' as const,
            strokeLinecap: 'round' as const,
            strokeLinejoin: 'round' as const,
          };
          const [a, b] = [m.points[0]!, m.points[m.points.length - 1]!];
          if (m.tool === 'box') {
            return (
              <rect
                key={m.id}
                x={Math.min(a[0], b[0])}
                y={Math.min(a[1], b[1])}
                width={Math.abs(b[0] - a[0])}
                height={Math.abs(b[1] - a[1])}
                {...common}
              />
            );
          }
          if (m.tool === 'arrow') {
            return (
              <line
                key={m.id}
                x1={a[0]}
                y1={a[1]}
                x2={b[0]}
                y2={b[1]}
                markerEnd={`url(#mark-head-${m.color})`}
                {...common}
              />
            );
          }
          return (
            <polyline key={m.id} points={m.points.map((p) => p.join(',')).join(' ')} {...common} />
          );
        })}
      </svg>
      {marks.map((m) => {
        const b = markBounds(m);
        return (
          <span
            key={m.id}
            className="pointer-events-none absolute -translate-y-full rounded-sm px-1 font-mono text-2xs leading-4 font-semibold"
            style={{
              left: `${b.x0 * 100}%`,
              top: `${b.y0 * 100}%`,
              background: MARK_HEX[m.color],
              color: m.color === 'yellow' ? '#1a1a1a' : '#ffffff',
            }}
          >
            {m.id}
          </span>
        );
      })}
    </>
  );
}
