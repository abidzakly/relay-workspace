import { useEffect, useRef, useState, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { vibrate, type HapticLevel } from '@/lib/haptics';
import { playSound, type SoundLevel } from '@/lib/sound/engine';
import { useReducedMotion } from '@/workspace/useMedia';
import { BodyPortal } from './BodyPortal';
import { DropTargets } from './DropTargets';
import { useToastEvents } from './events';
import { GlassStack } from './layouts/GlassStack';
import { Island } from './layouts/Island';
import { Pill } from './layouts/Pill';
import { useToastPrefs, type ToastLayout } from './prefs';
import { onToast, useToastStore, type ToastType } from './store';

export interface LayoutProps {
  expressive: boolean;
  /** The pointer is on the toasts: they open up and their timers wait. */
  hovered: boolean;
  setHovered: (on: boolean) => void;
}

const LAYOUTS: Record<ToastLayout, ComponentType<LayoutProps>> = {
  stack: GlassStack,
  island: Island,
  pill: Pill,
};

const SOUND: Partial<Record<ToastType, SoundLevel>> = {
  success: 'pop',
  error: 'tick',
  warning: 'tick',
  info: 'tick',
};
const HAPTIC: Partial<Record<ToastType, HapticLevel>> = {
  success: 'pop',
  error: 'burst',
  warning: 'tick',
};

/**
 * Draws the toasts in the layout picked in Settings → Appearance, and owns what every layout shares: the timers' holds
 * (pointer, focus, hidden tab), Esc, the screen-reader announcements and the expressive layer's sound and haptics.
 * Mount once, in the shell.
 */
export function Toaster() {
  const layout = useToastPrefs((s) => s.layout);
  const expressive = useToastPrefs((s) => s.expressive);
  const hold = useToastStore((s) => s.hold);
  const reduced = useReducedMotion();
  const [hovered, setHoveredState] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const { t } = useTranslation();
  const [said, setSaid] = useState<{ polite: string; assertive: string }>({
    polite: '',
    assertive: '',
  });

  useToastEvents();

  const setHovered = (on: boolean) => {
    setHoveredState(on);
    hold('hover', on);
  };

  // A hidden tab holds every timer: nothing should time out unseen.
  useEffect(() => {
    const sync = () => hold('hidden', document.hidden);
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, [hold]);

  // Focus inside a toast holds the timers too, and Esc there dismisses the newest.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const onIn = () => hold('focus', true);
    const onOut = (e: FocusEvent) => {
      if (!el.contains(e.relatedTarget as Node | null)) hold('focus', false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const newest = useToastStore.getState().toasts.at(-1);
      if (newest) {
        e.stopPropagation();
        useToastStore.getState().dismiss(newest.id);
      }
    };
    el.addEventListener('focusin', onIn);
    el.addEventListener('focusout', onOut);
    el.addEventListener('keydown', onKey);
    return () => {
      el.removeEventListener('focusin', onIn);
      el.removeEventListener('focusout', onOut);
      el.removeEventListener('keydown', onKey);
    };
  }, [hold]);

  // When the last toast goes, nothing is hovered any more (its pointerleave never fires).
  const empty = useToastStore((s) => s.toasts.length === 0);
  useEffect(() => {
    if (empty) {
      setHoveredState(false);
      hold('hover', false);
      hold('focus', false);
    }
  }, [empty, hold]);

  useEffect(
    () =>
      onToast(({ kind, toast }) => {
        const text = [toast.title, toast.description].filter(Boolean).join('. ');
        if (toast.type !== 'loading') {
          setSaid((s) =>
            toast.type === 'error' ? { ...s, assertive: text } : { ...s, polite: text },
          );
        }
        if (!useToastPrefs.getState().expressive || kind === 'bump') return;
        const sound = SOUND[toast.type];
        if (sound) playSound(sound);
        const haptic = HAPTIC[toast.type];
        if (haptic && !reduced) vibrate(haptic);
      }),
    [reduced],
  );

  const Layout = LAYOUTS[layout];
  return (
    <BodyPortal>
      <div ref={host}>
        <DropTargets />
        <Layout expressive={expressive} hovered={hovered} setHovered={setHovered} />
        {/* The cards themselves stay silent; these two speak for them once per message. */}
        <div className="sr-only" role="status" aria-live="polite" aria-label={t('toast.region')}>
          {said.polite}
        </div>
        <div className="sr-only" role="alert" aria-live="assertive">
          {said.assertive}
        </div>
      </div>
    </BodyPortal>
  );
}
