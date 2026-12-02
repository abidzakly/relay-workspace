import { ArrowDownToLine, Ban, Check, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useReducedMotion } from '@/workspace/useMedia';
import { useTranslation } from 'react-i18next';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { useDropStore, type DropStyle } from '@/store/dropzone';
import type { DragItem, DragPreview } from './useDropzone';
import './dropzone.css';

const SHORT: Record<string, string> = {
  markdown: 'MD',
  plain: 'TXT',
  jpeg: 'JPG',
  'svg+xml': 'SVG',
  'octet-stream': 'FILE',
  javascript: 'JS',
  typescript: 'TS',
};

/** A short label for a dragged file's type: `image/png` → PNG, `text/markdown` → MD. Unknown → FILE. */
function typeLabel(type: string): string {
  const sub = (type.split('/')[1] ?? '').split(';')[0]!;
  const name = SHORT[sub] ?? sub.split(/[+.-]/).pop() ?? '';
  return (name || 'file').slice(0, 4).toUpperCase();
}

const CHIPS_MAX = 6;

/**
 * Covers an upload area while files are dragged over it (its parent must be `relative`). The look follows Settings >
 * Appearance: a frosted glass veil (default) or a pad the files land on. A drop that would be turned down says why
 * before the user lets go. `compact` lays it out in one row for small areas.
 */
export function DropOverlay({
  drag,
  title,
  hint,
  compact = false,
  style: forced,
}: {
  drag: DragPreview | null;
  /** What the drop does: "Drop to attach", "Drop the config file". */
  title: string;
  /** What fits: types and limits. */
  hint?: string;
  compact?: boolean;
  /** Overrides the Appearance choice (the settings preview). */
  style?: DropStyle;
}) {
  const chosen = useDropStore((s) => s.style);
  const style = forced ?? chosen;
  const reduced = useReducedMotion() ?? false;
  return (
    <AnimatePresence>
      {drag && (
        <motion.div
          key={style}
          aria-hidden
          data-reject={drag.rejected || undefined}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0.08 : 0.16 }}
          className={cn(
            'dz pointer-events-none absolute inset-0 z-20 overflow-hidden',
            style === 'veil' ? 'dz-veil' : 'dz-pad-scrim',
            compact && 'dz-compact',
          )}
        >
          {style === 'veil' ? (
            <Veil drag={drag} title={title} hint={hint} compact={compact} reduced={reduced} />
          ) : (
            <Pad drag={drag} title={title} hint={hint} compact={compact} reduced={reduced} />
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

interface PartProps {
  drag: DragPreview;
  title: string;
  hint: string | undefined;
  compact: boolean;
  reduced: boolean;
}

function Mark({ rejected, className }: { rejected: boolean; className?: string }) {
  const Icon = rejected ? Ban : ArrowDownToLine;
  return (
    <span className={cn('dz-mark grid shrink-0 place-items-center rounded-full', className)}>
      <Icon className="size-[55%]" aria-hidden />
    </span>
  );
}

function Veil({ drag, title, hint, compact, reduced }: PartProps) {
  return (
    <div
      className={cn(
        'grid size-full place-items-center p-3 text-center',
        compact && 'flex items-center justify-center gap-2 p-1.5 text-left',
      )}
    >
      <motion.div
        initial={reduced ? false : { scale: 0.94, y: 4 }}
        animate={{ scale: 1, y: 0 }}
        transition={SPRING.settle}
        className={cn('grid justify-items-center gap-1.5', compact && 'flex items-center gap-2')}
      >
        <Mark rejected={drag.rejected} className={compact ? 'size-7' : 'size-11'} />
        {(title || drag.rejected) && (
          <div className={cn('grid gap-0.5', compact && 'min-w-0')}>
            <p
              className={cn(
                'dz-title font-semibold tracking-tight',
                compact ? 'truncate text-xs' : 'text-sm',
              )}
            >
              {drag.rejected ? drag.reason : title}
            </p>
            {hint && !compact && <p className="text-xs text-muted-foreground">{hint}</p>}
          </div>
        )}
      </motion.div>
    </div>
  );
}

function Chip({ item, i, reduced }: { item: DragItem; i: number; reduced: boolean }) {
  return (
    <motion.li
      initial={reduced ? false : { y: -14, opacity: 0, scale: 0.9 }}
      animate={{ y: 0, opacity: 1, scale: 1 }}
      transition={{ ...SPRING.settle, delay: reduced ? 0 : 0.04 * i }}
      className={cn('dz-chip flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-2xs')}
      data-bad={!item.ok || undefined}
    >
      {item.ok ? <Check className="size-3" aria-hidden /> : <X className="size-3" aria-hidden />}
      {typeLabel(item.type)}
    </motion.li>
  );
}

function Pad({ drag, title, hint, compact, reduced }: PartProps) {
  const { t } = useTranslation();
  const shown = drag.items.slice(0, CHIPS_MAX);
  const more = drag.items.length - shown.length;
  const bad = drag.items.filter((x) => !x.ok).length;
  return (
    <motion.div
      initial={reduced ? false : { y: 18, opacity: 0.6 }}
      animate={{ y: 0, opacity: 1 }}
      transition={SPRING.settle}
      className={cn(
        'dz-pad absolute grid content-center gap-2 rounded-surface p-3',
        compact
          ? 'inset-1 flex items-center justify-center gap-2 p-1.5'
          : 'inset-x-3 bottom-3 max-h-[calc(100%-1.5rem)]',
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Mark rejected={drag.rejected} className={compact ? 'size-6' : 'size-8'} />
        <div className={cn('grid min-w-0', !title && !drag.rejected && 'hidden')}>
          <p className="dz-title truncate text-sm font-semibold tracking-tight">
            {drag.rejected ? drag.reason : title}
          </p>
          {!compact && (
            <p className="truncate text-xs text-muted-foreground">
              {bad > 0
                ? t('shell.dropzone.summaryBad', { count: drag.items.length, bad })
                : (hint ?? t('shell.dropzone.summary', { count: drag.items.length }))}
            </p>
          )}
        </div>
      </div>
      {!compact && shown.length > 0 && (
        <ul className="flex flex-wrap gap-1">
          {shown.map((it, i) => (
            <Chip key={i} item={it} i={i} reduced={reduced} />
          ))}
          {more > 0 && (
            <li className="dz-chip rounded-full px-2 py-0.5 font-mono text-2xs">+{more}</li>
          )}
        </ul>
      )}
    </motion.div>
  );
}
