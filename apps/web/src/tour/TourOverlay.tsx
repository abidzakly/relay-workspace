import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { SPRING } from '@/lib/motion/presets';
import { emit } from '@/lib/reward/engine';
import { useUiStore } from '@/store/ui';
import { findAnchor } from './anchors';
import { useTourBus } from './tourBus';
import type { TourChapter } from './types';

export interface StepCopy {
  title: string;
  body: string;
  /** What a mission asks the user to do. */
  task?: string;
}

const PAD = 8;
const CARD_W = 340;
const GAP = 14;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Re-measure the anchor on resize, scroll and layout changes; it may mount a moment after the step starts. */
function useAnchorBox(find: () => HTMLElement | null): Box | null {
  const [box, setBox] = useState<Box | null>(null);
  useLayoutEffect(() => {
    let raf = 0;
    let ro: ResizeObserver | undefined;
    let watched: HTMLElement | null = null;
    let tries = 0;
    const measure = () => {
      const el = find();
      if (el !== watched) {
        ro?.disconnect();
        watched = el;
        if (el) {
          ro = new ResizeObserver(measure);
          ro.observe(el);
        }
      }
      if (!el) {
        setBox(null);
        // The anchor can mount late (a lazy page, a menu animating in): look for it for about a second.
        if (tries++ < 60) raf = requestAnimationFrame(measure);
        return;
      }
      const r = el.getBoundingClientRect();
      setBox((old) =>
        old && old.x === r.x && old.y === r.y && old.w === r.width && old.h === r.height
          ? old
          : { x: r.x, y: r.y, w: r.width, h: r.height },
      );
    };
    measure();
    const again = () => measure();
    window.addEventListener('resize', again);
    window.addEventListener('scroll', again, true);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('resize', again);
      window.removeEventListener('scroll', again, true);
    };
  }, [find]);
  return box;
}

function cardPosition(box: Box | null): { left: number; top: number } | null {
  if (!box) return null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const left = Math.min(Math.max(12, box.x + box.w / 2 - CARD_W / 2), vw - CARD_W - 12);
  const below = box.y + box.h + PAD + GAP;
  const top = below + 190 < vh ? below : Math.max(12, box.y - PAD - GAP - 190);
  return { left, top };
}

/**
 * One chapter of the tour: a dimmed layer with a cut-out around the step's `data-tour` element and a coach card.
 * The dim layer lets clicks through, so a mission ("open the palette") is done on the real UI. A step with no
 * anchor, or whose anchor is not on screen, shows a centred card instead. Esc skips the chapter; ←/→ move.
 */
export function TourOverlay({
  chapter,
  startAt = 0,
  copy,
  onStep,
  onDone,
  onSkip,
  onExit,
}: {
  chapter: TourChapter;
  startAt?: number;
  copy: (stepId: string) => StepCopy;
  /** Called when the step changes, to save a resume point. */
  onStep?: (index: number) => void;
  onDone: () => void;
  /** Skip this chapter and go on to the next one. */
  onSkip: () => void;
  /** Leave the tour (Esc or the close button); the chapter keeps its resume point. */
  onExit: () => void;
}) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const mode = useUiStore((s) => s.homeMode);
  const seen = useTourBus((s) => s.seen);
  const [at, setAt] = useState(Math.min(startAt, chapter.steps.length - 1));
  const [pulse, setPulse] = useState(0);
  const cardRef = useRef<HTMLDivElement>(null);

  const step = chapter.steps[at];
  const last = at === chapter.steps.length - 1;
  const find = useCallback(
    () =>
      (step?.anchor ? findAnchor(step.anchor, mode) : null) ??
      (step?.fallback ? findAnchor(step.fallback, mode) : null),
    [step, mode],
  );
  const box = useAnchorBox(find);
  const pos = cardPosition(box);
  const missionDone = step?.mission ? seen.has(step.mission.event) : true;

  // A mission is rewarded the moment its real event arrives (cosmetic only, once per chapter+mission).
  useEffect(() => {
    if (step?.mission && missionDone) {
      emit({ level: 'tick', key: `tour:${chapter.id}:${step.mission.id}` });
    }
  }, [chapter.id, step, missionDone]);

  const go = useCallback(
    (to: number) => {
      setAt(to);
      onStep?.(to);
    },
    [onStep],
  );
  const next = useCallback(() => (last ? onDone() : go(at + 1)), [last, onDone, go, at]);

  useEffect(() => {
    cardRef.current?.focus({ preventScroll: true });
  }, [at]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onExit();
    } else if (e.key === 'ArrowRight' && (missionDone || !step?.mission)) {
      e.preventDefault();
      next();
    } else if (e.key === 'ArrowLeft' && at > 0) {
      e.preventDefault();
      go(at - 1);
    } else if (e.key === 'Tab' && !step?.mission) {
      // Focus stays on the card, except while a mission asks the user to use the page.
      const items = cardRef.current?.querySelectorAll<HTMLElement>('button:not([disabled])');
      if (!items || items.length === 0) return;
      const first = items[0]!;
      const lastEl = items[items.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  if (!step) return null;
  const text = copy(step.id);
  const fade = reduced ? { duration: 0.15 } : SPRING.settle;

  return (
    <div className="pointer-events-none fixed inset-0 z-[80]" aria-hidden={false}>
      {box ? (
        <motion.div
          key={`ring-${at}`}
          className="absolute rounded-xl ring-2 ring-primary"
          style={{ boxShadow: '0 0 0 9999px color-mix(in oklch, black 52%, transparent)' }}
          initial={false}
          animate={{
            left: box.x - PAD,
            top: box.y - PAD,
            width: box.w + PAD * 2,
            height: box.h + PAD * 2,
            opacity: 1,
          }}
          transition={fade}
        />
      ) : (
        <div className="absolute inset-0 bg-black/50" />
      )}
      {pulse > 0 && box ? (
        <motion.div
          key={`pulse-${pulse}`}
          className="absolute rounded-xl ring-2 ring-primary"
          style={{
            left: box.x - PAD,
            top: box.y - PAD,
            width: box.w + PAD * 2,
            height: box.h + PAD * 2,
          }}
          initial={{ opacity: 0.9, scale: 1 }}
          animate={{ opacity: 0, scale: reduced ? 1 : 1.18 }}
          transition={{ duration: 0.7 }}
        />
      ) : null}
      <AnimatePresence mode="wait">
        <motion.div
          key={`${chapter.id}-${at}`}
          ref={cardRef}
          role="dialog"
          aria-modal="false"
          aria-label={t('tour.region')}
          tabIndex={-1}
          onKeyDown={onKeyDown}
          initial={{ opacity: 0, y: reduced ? 0 : 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={fade}
          className="pointer-events-auto absolute rounded-2xl border border-[var(--glass-border)] bg-[var(--glass-bg-solid)] p-4 shadow-xl outline-none backdrop-blur"
          style={
            pos
              ? { left: pos.left, top: pos.top, width: CARD_W }
              : { left: '50%', top: '50%', width: CARD_W, translate: '-50% -50%' }
          }
        >
          <div className="flex items-start justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              {t('tour.step', { n: at + 1, total: chapter.steps.length })}
            </p>
            <button
              type="button"
              onClick={onExit}
              aria-label={t('tour.close')}
              className="-m-1 rounded p-1 text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
          <h3 className="mt-1 font-serif text-lg leading-snug">{text.title}</h3>
          <p className="mt-1.5 text-sm text-muted-foreground">{text.body}</p>
          {step.mission && text.task ? (
            <p className="mt-3 text-sm font-medium">{text.task}</p>
          ) : null}
          {step.mission ? (
            <p className="mt-3 flex items-center gap-1.5 text-sm" role="status" aria-live="polite">
              {missionDone ? (
                <>
                  <Check className="size-4 text-primary" aria-hidden />
                  {t('tour.missionDone')}
                </>
              ) : (
                <Button variant="outline" size="sm" onClick={() => setPulse((n) => n + 1)}>
                  {t('tour.showMe')}
                </Button>
              )}
            </p>
          ) : null}
          <div className="mt-4 flex items-center justify-between">
            <Button variant="ghost" size="sm" onClick={onSkip}>
              {t('tour.skip')}
            </Button>
            <span className="flex gap-2">
              {at > 0 ? (
                <Button variant="outline" size="sm" onClick={() => go(at - 1)}>
                  {t('tour.back')}
                </Button>
              ) : null}
              <Button size="sm" onClick={next}>
                {last ? t('tour.finish') : t('tour.next')}
              </Button>
            </span>
          </div>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
