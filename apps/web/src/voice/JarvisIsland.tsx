import { AnimatePresence, motion, useDragControls, type PanInfo } from 'motion/react';
import { forwardRef, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { AudioLines, ChevronUp, Mic, MicOff, Pause } from 'lucide-react';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';
import { latestExchange, type IslandPhase, type IslandView, type Turn } from './voiceState';

/** The toast Island's content swap: a soft blur in and out while the shape around it morphs. */
const fade = {
  initial: { opacity: 0, filter: 'blur(6px)', scale: 0.96 },
  animate: { opacity: 1, filter: 'blur(0px)', scale: 1 },
  exit: { opacity: 0, filter: 'blur(6px)', scale: 0.96 },
};
const fadeReduced = { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } };

interface Props {
  phase: IslandPhase;
  muted: boolean;
  /** Waiting for the wake word with nothing to say: only a small dot. */
  compact: boolean;
  warn: boolean;
  /** What the island says next to the microphone. */
  label: string;
  /** Shown as the dot's tooltip. */
  idleTitle: string;
  wakePhrase: string;
  turns: Turn[];
  view: IslandView;
  setView: (view: IslandView) => void;
  onMute: () => void;
  pauseControls: { resume: () => void; skip: () => void } | null;
}

/**
 * Jarvis's Dynamic Island: one black shape that is a dot while waiting, a pill while it works, and opens into the
 * conversation. A new line peeks (only the latest exchange); a tap on the body opens every line since the wake word
 * and a second tap folds it back. The microphone always mutes. Morphs on the toast Island's spring.
 */
export const JarvisIsland = forwardRef<HTMLElement, Props>(function JarvisIsland(
  {
    phase,
    muted,
    compact,
    warn,
    label,
    idleTitle,
    wakePhrase,
    turns,
    view,
    setView,
    onMute,
    pauseControls,
  },
  ref,
) {
  const { t } = useTranslation();
  const reduced = useReducedMotion();
  const drag = useDragControls();
  const listRef = useRef<HTMLDivElement>(null);
  const has = turns.length > 0;
  const open = has && view !== 'pill';
  const shown = view === 'full' ? turns : latestExchange(turns);
  const swap = reduced ? fadeReduced : fade;

  // The newest line stays in view.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns, view]);

  /** The body: a pill or a peek opens the whole conversation; the whole conversation folds back. */
  const toggle = () => setView(view === 'full' ? 'pill' : 'full');
  /** A flick up folds it, like the toast Island's flick toward its edge. */
  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y < -40 || info.velocity.y < -500) setView('pill');
  };

  const Icon = muted
    ? MicOff
    : phase === 'speaking'
      ? AudioLines
      : phase === 'paused'
        ? Pause
        : Mic;

  return (
    <motion.section
      ref={ref}
      layout={!reduced}
      aria-live="polite"
      transition={SPRING.settle}
      animate={{ scale: !reduced && phase === 'listening' && !open && !compact ? 1.06 : 1 }}
      style={{ borderRadius: open ? 24 : 999, transformOrigin: 'top center' }}
      drag={open && !reduced ? 'y' : false}
      dragControls={drag}
      dragListener={false}
      dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={{ top: 0.6, bottom: 0.08 }}
      dragSnapToOrigin
      onDragEnd={onDragEnd}
      className={cn(
        'pointer-events-auto relative overflow-hidden bg-black text-white shadow-lg ring-1 ring-white/10',
        open ? 'w-[min(92vw,40rem)] bg-black/90 backdrop-blur' : 'max-w-[min(92vw,40rem)]',
        warn && 'ring-amber-400/60',
      )}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {compact && !open ? (
          <motion.button
            key="dot"
            type="button"
            layout={!reduced ? 'position' : false}
            {...swap}
            transition={SPRING.settle}
            data-tour="voice-mute"
            // With a conversation to look back on, the dot opens it; the microphone inside then mutes.
            onClick={has ? () => setView('full') : onMute}
            aria-label={has ? t('voice.island.expand') : t('voice.mute.off')}
            title={has ? t('voice.island.expand') : idleTitle}
            className="flex size-6 items-center justify-center opacity-60 hover:opacity-100 focus-visible:opacity-100"
          >
            <Mic className="size-3.5 shrink-0" />
            <span className="sr-only">{label}</span>
          </motion.button>
        ) : (
          <motion.div
            key="body"
            layout={!reduced ? 'position' : false}
            {...swap}
            transition={SPRING.settle}
          >
            <div
              // Only the head starts a flick, so the list below still scrolls by touch.
              onPointerDown={(e) => open && !reduced && drag.start(e)}
              style={open ? { touchAction: 'none' } : undefined}
              className={cn(
                'flex items-center gap-2 py-2 text-xs',
                open ? 'px-4' : phase === 'idle' || phase === 'muted' ? 'px-4' : 'px-6',
              )}
            >
              <button
                type="button"
                data-tour="voice-mute"
                onClick={onMute}
                onPointerDown={(e) => e.stopPropagation()}
                aria-label={muted ? t('voice.mute.on') : t('voice.mute.off')}
                className="-m-1 shrink-0 rounded-full p-1 hover:bg-white/15 focus-visible:bg-white/15"
              >
                <Icon
                  className={cn(
                    'size-3.5',
                    warn && 'text-amber-400',
                    phase === 'listening' && 'animate-pulse text-red-400',
                    muted && 'text-red-400',
                  )}
                />
              </button>
              {has ? (
                <button
                  type="button"
                  onClick={toggle}
                  aria-expanded={view === 'full'}
                  title={view === 'full' ? t('voice.island.collapse') : t('voice.island.expand')}
                  className="line-clamp-2 min-w-0 flex-1 cursor-pointer rounded text-left break-words focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/40"
                >
                  {muted ? t('voice.island.muted') : label}
                </button>
              ) : (
                <span className="line-clamp-2 min-w-0 break-words">
                  {muted ? t('voice.island.muted') : label}
                </span>
              )}
              {phase === 'paused' && pauseControls && (
                <span className="ml-1 flex shrink-0 gap-1.5">
                  <button
                    type="button"
                    onClick={pauseControls.resume}
                    onPointerDown={(e) => e.stopPropagation()}
                    className="rounded-full bg-white/15 px-2.5 py-0.5 hover:bg-white/25 focus-visible:bg-white/25"
                  >
                    {t('voice.island.resume')}
                  </button>
                  <button
                    type="button"
                    onClick={pauseControls.skip}
                    onPointerDown={(e) => e.stopPropagation()}
                    className="rounded-full bg-white/15 px-2.5 py-0.5 hover:bg-white/25 focus-visible:bg-white/25"
                  >
                    {t('voice.island.skip')}
                  </button>
                </span>
              )}
              {open && (
                <button
                  type="button"
                  onClick={() => setView('pill')}
                  onPointerDown={(e) => e.stopPropagation()}
                  aria-label={t('voice.island.collapse')}
                  title={t('voice.island.collapse')}
                  className="-m-1 ml-auto shrink-0 rounded-full p-1 text-white/60 hover:bg-white/15 hover:text-white focus-visible:bg-white/15"
                >
                  <ChevronUp className="size-3.5" />
                </button>
              )}
            </div>
            <AnimatePresence mode="popLayout" initial={false}>
              {open && (
                <motion.div
                  key={view}
                  ref={listRef}
                  role="region"
                  aria-label={t('voice.island.conversation', { name: wakePhrase })}
                  layout={!reduced ? 'position' : false}
                  {...swap}
                  transition={SPRING.settle}
                  className={cn(
                    'grid gap-3 overflow-y-auto border-t border-white/10 px-4 py-3 text-sm',
                    view === 'full' ? 'max-h-[60vh]' : 'max-h-[30vh]',
                  )}
                >
                  {shown.map((turn, i) => (
                    <TurnLine
                      key={`${view}:${turns.length - shown.length + i}`}
                      turn={turn}
                      name={wakePhrase}
                    />
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  );
});

function TurnLine({ turn, name }: { turn: Turn; name: string }) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-0.5">
      <span className="text-[10px] font-medium tracking-wide text-white/50 uppercase">
        {turn.who === 'you' ? t('voice.island.you') : name}
      </span>
      <p
        className={cn(
          'break-words whitespace-pre-wrap',
          turn.who === 'you' ? 'text-white/60' : 'text-white',
        )}
      >
        {turn.text}
      </p>
      {turn.error && (
        <p className="text-xs text-amber-400">
          {turn.error === 'playBlocked'
            ? t('voice.island.playBlocked')
            : t('voice.island.problem', { message: turn.error })}
        </p>
      )}
    </div>
  );
}
