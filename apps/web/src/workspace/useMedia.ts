import { useSyncExternalStore } from 'react';
import { useLightweight } from '@/lib/lightweight';

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const q = matchMedia(query);
      q.addEventListener('change', onChange);
      return () => q.removeEventListener('change', onChange);
    },
    () => matchMedia(query).matches,
  );
}

/** The OS asks for less motion, or Lightweight mode is on (Settings → Appearance). */
export function useReducedMotion(): boolean {
  const os = useMedia('(prefers-reduced-motion: reduce)');
  const lite = useLightweight();
  return os || lite;
}
/** Phones and narrow windows: lighter rendering, a stepped-back camera, pages full screen. */
export const useNarrow = () => useMedia('(max-width: 767px)');
export const useCoarsePointer = () => useMedia('(pointer: coarse)');
/** Desktop widths (Tailwind `lg`): side rails fit next to the content. */
export const useWide = () => useMedia('(min-width: 1024px)');
/**
 * A phone held upright: narrower than any tablet (the smallest, iPad mini, is 744 px portrait) and taller than
 * wide. Sprint Harbor magnifies zones here because the scene's crates shrink to ~10 px.
 */
export const usePhonePortrait = () => useMedia('(max-width: 599px) and (orientation: portrait)');

export function useHidden(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      document.addEventListener('visibilitychange', onChange);
      return () => document.removeEventListener('visibilitychange', onChange);
    },
    () => document.hidden,
  );
}
