import { AnimatePresence, motion, useMotionValue, useTransform } from 'motion/react';
import { X } from 'lucide-react';
import { useEffect, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { Spinner } from '@/components/loading';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { toastProgress, type Toast, type ToastType } from './store';

/** Each type's ink. Loading has none: it is not news yet. */
export const TONE: Record<ToastType, string> = {
  success: 'var(--success)',
  error: 'var(--destructive)',
  warning: 'var(--warning)',
  info: 'var(--emphasis)',
  loading: 'var(--muted-foreground)',
};

export const toneStyle = (type: ToastType) => ({ '--tone': TONE[type] }) as CSSProperties;

const draw = {
  initial: { pathLength: 0, opacity: 0 },
  animate: { pathLength: 1, opacity: 1 },
};

/** The glyphs draw themselves in, so a spinner that becomes a check reads as "done", not as a swap. */
function Glyph({ type }: { type: ToastType }) {
  const common = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2.4,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  if (type === 'loading') return <Spinner className="size-4" />;
  return (
    <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
      {type === 'success' ? (
        <motion.path
          d="M5 12.5l4.5 4.5L19 7.5"
          {...common}
          {...draw}
          transition={{ duration: 0.36, ease: [0.65, 0, 0.35, 1], delay: 0.06 }}
        />
      ) : type === 'error' ? (
        <>
          <motion.path d="M7 7l10 10" {...common} {...draw} transition={{ duration: 0.2 }} />
          <motion.path
            d="M17 7L7 17"
            {...common}
            {...draw}
            transition={{ duration: 0.2, delay: 0.12 }}
          />
        </>
      ) : type === 'warning' ? (
        <>
          <motion.path d="M12 6v8" {...common} {...draw} transition={{ duration: 0.24 }} />
          <motion.circle
            cx="12"
            cy="18.2"
            r="1.1"
            fill="currentColor"
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ ...SPRING.wobble, delay: 0.2 }}
          />
        </>
      ) : (
        <>
          <motion.circle
            cx="12"
            cy="6.6"
            r="1.1"
            fill="currentColor"
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={SPRING.wobble}
          />
          <motion.path
            d="M12 10.5v7.5"
            {...common}
            {...draw}
            transition={{ duration: 0.24, delay: 0.08 }}
          />
        </>
      )}
    </svg>
  );
}

/** The type's mark in a tinted disc. Keyed by type, so a promise toast morphs spinner → check in place. */
export function ToastIcon({
  type,
  size = 'md',
  burst = false,
  rev,
}: {
  type: ToastType;
  size?: 'sm' | 'md';
  burst?: boolean;
  rev: number;
}) {
  return (
    <span
      style={toneStyle(type)}
      className={cn(
        'relative grid shrink-0 place-items-center rounded-full text-[var(--tone)]',
        'bg-[color-mix(in_oklch,var(--tone)_14%,transparent)] ring-1 ring-[color-mix(in_oklch,var(--tone)_28%,transparent)]',
        'transition-[background-color,box-shadow,color] duration-300',
        size === 'md' ? 'size-8' : 'size-6 [&_svg]:size-3.5',
      )}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={type}
          className="grid place-items-center"
          initial={{ scale: 0.4, opacity: 0, rotate: -30 }}
          animate={{ scale: 1, opacity: 1, rotate: 0 }}
          exit={{ scale: 0.4, opacity: 0, rotate: 30 }}
          transition={SPRING.wobble}
        >
          <Glyph type={type} />
        </motion.span>
      </AnimatePresence>
      {burst && type === 'success' ? <Burst key={rev} /> : null}
    </span>
  );
}

const SPARKS = Array.from({ length: 9 }, (_, i) => (i / 9) * Math.PI * 2);

/** Expressive only: a ring of sparks leaving the check. */
function Burst() {
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0">
      {SPARKS.map((a, i) => (
        <motion.span
          key={i}
          className="absolute top-1/2 left-1/2 size-1 rounded-full bg-[var(--tone)]"
          initial={{ x: '-50%', y: '-50%', scale: 1, opacity: 1 }}
          animate={{
            x: `calc(-50% + ${Math.cos(a) * 22}px)`,
            y: `calc(-50% + ${Math.sin(a) * 22}px)`,
            scale: 0,
            opacity: 0,
          }}
          transition={{ duration: 0.6, ease: [0.2, 0.7, 0.3, 1], delay: 0.18 }}
        />
      ))}
      <motion.span
        className="absolute inset-0 rounded-full ring-2 ring-[var(--tone)]"
        initial={{ scale: 1, opacity: 0.7 }}
        animate={{ scale: 2.2, opacity: 0 }}
        transition={{ duration: 0.55, ease: 'easeOut', delay: 0.12 }}
      />
    </span>
  );
}

/** ×3 when the same message came three times. Pops on every repeat. */
export function CountBadge({ count, rev }: { count: number; rev: number }) {
  const { t } = useTranslation();
  if (count < 2) return null;
  return (
    <motion.span
      key={rev}
      initial={{ scale: 1.5 }}
      animate={{ scale: 1 }}
      transition={SPRING.wobble}
      className="shrink-0 rounded-full bg-foreground/8 px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums"
      aria-label={t('toast.repeated', { count })}
    >
      ×{count}
    </motion.span>
  );
}

/** Time left as a ring around the × (a calm clock, not a countdown bar). Reads the store's timer every frame. */
export function CloseRing({
  toast,
  onClose,
  className,
}: {
  toast: Toast;
  onClose: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const left = useMotionValue(1);
  const offset = useTransform(left, (v) => (1 - v) * 1);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      left.set(toastProgress(toast.id).left);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [toast.id, toast.rev, left]);
  return (
    <button
      type="button"
      onClick={onClose}
      aria-label={t('toast.dismiss')}
      className={cn(
        'relative grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors',
        'hover:bg-foreground/8 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        className,
      )}
    >
      {toast.duration !== null ? (
        <svg viewBox="0 0 28 28" className="absolute inset-0 -rotate-90" aria-hidden>
          <motion.circle
            cx="14"
            cy="14"
            r="12"
            fill="none"
            stroke="currentColor"
            strokeOpacity={0.35}
            strokeWidth={1.5}
            strokeLinecap="round"
            pathLength={1}
            strokeDasharray="1 1"
            style={{ strokeDashoffset: offset }}
          />
        </svg>
      ) : null}
      <X className="size-3.5" aria-hidden />
    </button>
  );
}

export function ActionButton({
  toast,
  onDone,
  className,
}: {
  toast: Toast;
  onDone: () => void;
  className?: string;
}) {
  if (!toast.action) return null;
  const { label, onClick } = toast.action;
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.95, transition: SPRING.press }}
      onClick={() => {
        onClick();
        onDone();
      }}
      style={toneStyle(toast.type)}
      className={cn(
        'shrink-0 rounded-full px-3 py-1 text-xs font-medium transition-colors',
        'bg-foreground text-background hover:bg-foreground/85',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:outline-none',
        className,
      )}
    >
      {label}
    </motion.button>
  );
}

/** A soft wash of the type's ink from the icon's corner, like the meeting island's glow. */
export function Wash({ type }: { type: ToastType }) {
  return (
    <motion.span
      aria-hidden
      className="pointer-events-none absolute inset-0 -z-10"
      initial={false}
      animate={{
        background: `radial-gradient(90% 140% at 0% 50%, color-mix(in oklch, ${TONE[type]} ${
          type === 'loading' ? 6 : 16
        }%, transparent), transparent 70%)`,
      }}
      transition={{ duration: 0.4 }}
    />
  );
}

/** Expressive: the error shakes its head once; a repeat nudges. Plain: nothing. */
export function attention(type: ToastType, expressive: boolean, reduced: boolean) {
  if (!expressive || reduced) return undefined;
  if (type === 'error') return { x: [0, -7, 6, -4, 2, 0] };
  return undefined;
}
