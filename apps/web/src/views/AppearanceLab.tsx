import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, X } from 'lucide-react';
import { useEffect, useRef, useState, type ComponentType, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { BACKDROPS, Stage, type Backdrop } from '@/appearanceLab/Stage';
import { GlassSpecimens, GlassTopic } from '@/appearanceLab/topics/GlassTopic';
import { LayoutsTopic } from '@/appearanceLab/topics/LayoutsTopic';
import { MotionTopic } from '@/appearanceLab/topics/MotionTopic';
import { ThemeTopic } from '@/appearanceLab/topics/ThemeTopic';
import { ToastsTopic } from '@/appearanceLab/topics/ToastsTopic';
import { ThemeSync } from '@/components/ThemeSync';
import { Toaster } from '@/components/toast/Toaster';
import { LangSync } from '@/i18n/LangSync';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/workspace/useMedia';

const TOPICS = ['glass', 'theme', 'toasts', 'motion', 'layouts'] as const;
type Topic = (typeof TOPICS)[number];

const isTopic = (v: string | null): v is Topic => TOPICS.includes(v as Topic);

const PANELS: Record<Topic, ComponentType> = {
  glass: GlassTopic,
  theme: ThemeTopic,
  toasts: ToastsTopic,
  motion: MotionTopic,
  layouts: LayoutsTopic,
};

/** Where the lab returns to. */
const SETTINGS = '/settings#appearance';

/**
 * `/appearance`: the Appearance Lab. A full-screen live stage with a glass dock of topics; each topic's controls are
 * the real settings (the same stores as Settings → Appearance). `?topic=` keeps the open topic linkable.
 */
export function AppearanceLab() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const raw = params.get('topic');
  const topic: Topic = isTopic(raw) ? raw : 'glass';
  const [open, setOpen] = useState(true);
  const [backdrop, setBackdrop] = useState<Backdrop>('scene');
  const reduced = useReducedMotion();

  const pick = (next: Topic) => {
    if (next === topic) setOpen((o) => !o);
    else {
      setOpen(true);
      setParams({ topic: next }, { replace: true });
    }
  };

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest('input, textarea, select, [role="dialog"]')) return;
      void navigate(SETTINGS);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);

  useEffect(() => {
    document.title = `${t('appearanceLab.title')} · Relay`;
  }, [t]);

  const Panel = PANELS[topic];
  return (
    <div className="fixed inset-0 overflow-hidden bg-background text-foreground">
      <ThemeSync />
      <LangSync />
      <Toaster />
      <Stage backdrop={backdrop} />

      <header className="absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-3 p-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void navigate(SETTINGS)}
            aria-label={t('appearanceLab.close')}
            title={t('appearanceLab.close')}
            className="glass tactile grid size-10 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-4" />
          </button>
          <h1 className="glass hidden rounded-full px-4 py-2 font-serif text-lg leading-none sm:block">
            {t('appearanceLab.title')}
          </h1>
        </div>
        <BackdropSwitch value={backdrop} onPick={setBackdrop} />
      </header>

      <AnimatePresence>
        {topic === 'glass' ? <GlassSpecimens key="specimens" /> : null}
      </AnimatePresence>

      <div className="absolute inset-x-0 bottom-0 z-10 grid justify-items-center sm:bottom-5 sm:px-4">
        <motion.div
          layout={!reduced}
          transition={SPRING.settle}
          className="glass grid w-full gap-2 rounded-t-3xl p-2 sm:w-[min(58rem,100%)] sm:rounded-3xl"
        >
          <AnimatePresence initial={false} mode="popLayout">
            {open ? (
              <motion.div
                key={topic}
                id="lab-panel"
                role="tabpanel"
                aria-labelledby={`lab-tab-${topic}`}
                initial={reduced ? false : { opacity: 0, y: 12, filter: 'blur(4px)' }}
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                exit={{ opacity: 0, y: 8, filter: 'blur(4px)' }}
                transition={SPRING.settle}
                className="max-h-[min(56vh,34rem)] overflow-y-auto overscroll-contain px-3 pt-3 pb-1"
              >
                <Panel />
              </motion.div>
            ) : null}
          </AnimatePresence>
          <Tabs topic={topic} open={open} onPick={pick} />
        </motion.div>
      </div>
    </div>
  );
}

/** The dock's topic tabs. Arrow keys move between them; picking the open one folds the panel away. */
function Tabs({
  topic,
  open,
  onPick,
}: {
  topic: Topic;
  open: boolean;
  onPick: (t: Topic) => void;
}) {
  const { t } = useTranslation();
  const refs = useRef<Partial<Record<Topic, HTMLButtonElement | null>>>({});
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = TOPICS[(TOPICS.indexOf(topic) + step + TOPICS.length) % TOPICS.length]!;
    onPick(next);
    refs.current[next]?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label={t('appearanceLab.topicsLabel')}
      onKeyDown={onKey}
      className="flex items-center gap-1 overflow-x-auto"
    >
      {TOPICS.map((id) => {
        const on = id === topic;
        return (
          <button
            key={id}
            ref={(el) => {
              refs.current[id] = el;
            }}
            id={`lab-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={on}
            aria-controls={on && open ? 'lab-panel' : undefined}
            aria-expanded={on ? open : undefined}
            tabIndex={on ? 0 : -1}
            onClick={() => onPick(id)}
            className={cn(
              'relative flex h-10 shrink-0 items-center gap-1.5 rounded-2xl px-4 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-1 sm:justify-center',
              on ? 'text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {on ? (
              <motion.span
                layoutId="lab-tab-on"
                transition={SPRING.settle}
                className="absolute inset-0 rounded-2xl bg-primary"
              />
            ) : null}
            <span className="relative">{t(`appearanceLab.topics.${id}`)}</span>
            {on ? (
              <ChevronDown
                aria-hidden
                className={cn('relative size-3.5 transition-transform', !open && 'rotate-180')}
              />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** The backdrop picker, top right. */
function BackdropSwitch({ value, onPick }: { value: Backdrop; onPick: (b: Backdrop) => void }) {
  const { t } = useTranslation();
  return (
    <div
      role="radiogroup"
      aria-label={t('appearanceLab.backdrop.label')}
      className="glass flex gap-0.5 overflow-x-auto rounded-full p-1"
    >
      {BACKDROPS.map((b) => {
        const on = b === value;
        return (
          <button
            key={b}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onPick(b)}
            className={cn(
              'relative h-8 shrink-0 rounded-full px-3 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
              on ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {on ? (
              <motion.span
                layoutId="lab-backdrop-on"
                transition={SPRING.settle}
                className="absolute inset-0 rounded-full bg-card shadow-sm ring-1 ring-border"
              />
            ) : null}
            <span className="relative">{t(`appearanceLab.backdrop.${b}`)}</span>
          </button>
        );
      })}
    </div>
  );
}
