import { AnimatePresence, motion } from 'motion/react';
import { CircleHelp } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { agentModelLabel, featureTierOf, type AiTemplate } from '@relay/shared';
import { useSettings } from '@/lib/settingsApi';
import { SPRING } from '@/lib/motion/presets';
import { cn } from '@/lib/utils';
import { aiInfo as enAiInfo } from '@/i18n/locales/en/aiInfo';

const WIDTH = 304;
const GAP = 8;

/** Templates that have info copy. A template added later without copy shows no button rather than a key. */
const hasInfo = (f: AiTemplate): boolean => f in enAiInfo.feature;

/**
 * A small "?" next to an AI feature. It opens a card that says what the feature does, what Relay sends to the AI, a
 * tip, and which tier (or own choice) runs it, with a link to Settings > AI engines. Opens on click or tap, not hover,
 * so it works on touch. Portalled like `Dropdown`, with `data-floating-menu` so dialogs ignore clicks inside it.
 * `feature` may list a trigger and its follow-up chat: the first one names the card, each one adds its own text.
 */
export function AiInfo({
  feature,
  className,
}: {
  feature: AiTemplate | AiTemplate[];
  className?: string;
}) {
  const { t } = useTranslation();
  const features = (Array.isArray(feature) ? feature : [feature]).filter(hasInfo);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const [pos, setPos] = useState<CSSProperties>({});
  const btn = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const settings = useSettings().data;

  const place = useCallback(() => {
    const rect = btn.current?.getBoundingClientRect();
    if (!rect) return;
    const isUp = window.innerHeight - rect.bottom < 280 && rect.top > 280;
    const width = Math.min(WIDTH, window.innerWidth - 2 * GAP);
    const left = Math.min(
      Math.max(GAP, rect.left + rect.width / 2 - width / 2),
      window.innerWidth - width - GAP,
    );
    setUp(isUp);
    setPos({
      ...(isUp ? { bottom: window.innerHeight - rect.top + GAP } : { top: rect.bottom + GAP }),
      left,
      width,
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!btn.current?.contains(target) && !card.current?.contains(target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Close the card only, not the dialog it sits in.
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      btn.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  if (features.length === 0) return null;
  const first = features[0]!;
  const name = t(`aiTiers.feature.${first}.label`);
  const stop = (e: ReactMouseEvent) => e.stopPropagation();

  const runsOn = (f: AiTemplate): string | null => {
    if (!settings) return null;
    const own = settings.aiModels[f];
    if (own?.engine || own?.model) {
      const parts = [
        own.engine ? t(`aiTiers.engines.${own.engine}`) : null,
        own.model ? agentModelLabel(own.model) : null,
      ].filter(Boolean);
      return t('aiInfo.ownChoice', { choice: parts.join(' · ') });
    }
    return t('aiInfo.tier', { tier: t(`aiTiers.tier.${featureTierOf(settings.aiTiers, f)}`) });
  };

  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label={t('aiInfo.open', { name })}
        title={t('aiInfo.open', { name })}
        aria-expanded={open}
        aria-controls={open ? `${id}-card` : undefined}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        onMouseDown={stop}
        className={cn(
          'inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-expanded:text-foreground',
          className,
        )}
      >
        <CircleHelp aria-hidden className="size-3.5" />
      </button>
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              ref={card}
              id={`${id}-card`}
              role="dialog"
              aria-label={name}
              data-floating-menu=""
              style={pos}
              onClick={stop}
              initial={{ opacity: 0, y: up ? 6 : -6, filter: 'blur(6px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              exit={{ opacity: 0, y: up ? 4 : -4, filter: 'blur(4px)' }}
              transition={SPRING.settle}
              className="pointer-events-auto fixed z-[70] grid max-h-[min(28rem,calc(100vh-2rem))] gap-3 overflow-y-auto overscroll-contain rounded-surface border border-hairline bg-popover/95 p-4 text-left text-sm font-normal text-foreground normal-case shadow-float backdrop-blur-md motion-reduce:transition-none"
            >
              <p className="flex items-center gap-2 font-medium">
                <span className="rounded-full border border-hairline px-1.5 text-2xs text-muted-foreground">
                  {t('aiInfo.badge')}
                </span>
                {name}
              </p>
              {features.map((f) => (
                <div key={f} className="grid gap-2">
                  {features.length > 1 && (
                    <p className="text-xs font-medium">{t(`aiTiers.feature.${f}.label`)}</p>
                  )}
                  <Row label={t('aiInfo.what')} text={t(`aiInfo.feature.${f}.what`)} />
                  <Row label={t('aiInfo.sends')} text={t(`aiInfo.feature.${f}.sends`)} />
                  <Row label={t('aiInfo.tip')} text={t(`aiInfo.feature.${f}.tip`)} />
                  {runsOn(f) && <Row label={t('aiInfo.runsOn')} text={runsOn(f)!} />}
                </div>
              ))}
              <Link
                to="/settings#ai"
                onClick={() => setOpen(false)}
                className="w-fit text-xs underline underline-offset-2 hover:text-foreground"
              >
                {t('aiInfo.changeModel')}
              </Link>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

function Row({ label, text }: { label: string; text: string }) {
  return (
    <div className="grid gap-0.5">
      <p className="text-2xs tracking-wide text-muted-foreground uppercase">{label}</p>
      <p className="text-xs leading-relaxed text-pretty">{text}</p>
    </div>
  );
}
