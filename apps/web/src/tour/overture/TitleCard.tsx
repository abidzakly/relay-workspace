import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** Seconds each line stays; the card closes itself after the last. */
export const LINE_SECONDS = 2.4;
const LINES = ['one', 'two', 'three'] as const;

/** The overture lines as DOM text, over whatever is behind: the whole overture in 2D, and the words of the 3D ones. */
export function OvertureLines({ at, plate = false }: { at: number; plate?: boolean }) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-[22%] grid place-items-center px-6 text-center">
      {LINES.map((k, i) => (
        <motion.p
          key={k}
          aria-hidden={i !== at}
          className={cn(
            'col-start-1 row-start-1 font-serif',
            i === 0 ? 'text-5xl tracking-tight' : 'text-3xl',
            // Over a 3D scene the words get a soft plate, so the ring text and glass behind never cut into them.
            plate && 'rounded-full bg-background/75 px-8 py-2 backdrop-blur-sm',
          )}
          initial={false}
          animate={{ opacity: i === at ? 1 : 0, y: i === at || reduced ? 0 : 10 }}
          transition={{ duration: reduced ? 0.15 : 0.7, ease: 'easeOut' }}
        >
          {t(`tour.overture.${k}`)}
        </motion.p>
      ))}
    </div>
  );
}

/** Which line is on screen after `seconds`; past the end it is `LINES.length`. */
export const lineAt = (seconds: number, lineSeconds = LINE_SECONDS): number =>
  Math.floor(seconds / lineSeconds);
export const OVERTURE_LINES = LINES.length;

/** The skip and start buttons shared by every overture. */
export function OvertureControls({ onDone, last }: { onDone: () => void; last: boolean }) {
  const { t } = useTranslation();
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault();
        onDone();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onDone]);
  return (
    <div className="absolute inset-x-0 bottom-8 flex justify-center gap-3">
      {last ? null : (
        <Button variant="ghost" size="sm" onClick={onDone}>
          {t('tour.overture.skip')}
        </Button>
      )}
      <Button size="sm" onClick={onDone} autoFocus>
        {t('tour.overture.start')}
      </Button>
    </div>
  );
}

/** Seconds since the overture began, ticking every 50 ms, for the words and the 3D scene to follow. */
export function useOvertureClock(running = true): number {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) return;
    const t0 = performance.now();
    const id = setInterval(() => setSeconds((performance.now() - t0) / 1000), 50);
    return () => clearInterval(id);
  }, [running]);
  return seconds;
}

/** The overture with no 3D: the same words on a calm paper card. Also the fallback of every other overture. */
export function TitleCard({ onDone }: { onDone: () => void }) {
  const seconds = useOvertureClock();
  const at = lineAt(seconds);
  const done = at >= OVERTURE_LINES;
  useEffect(() => {
    if (done) onDone();
  }, [done, onDone]);
  return (
    <div className="fixed inset-0 z-[90] bg-background" role="dialog" aria-modal="true">
      <OvertureLines at={Math.min(at, OVERTURE_LINES - 1)} />
      <OvertureControls onDone={onDone} last={at >= OVERTURE_LINES - 1} />
    </div>
  );
}
