import { useUiStore } from '@/store/ui';

/** The OS asks for less motion. */
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

/**
 * Lightweight mode (Settings → Appearance): no animation, transition, blur or 3D anywhere. CSS reads it from
 * `html[data-lite]`, set before paint by `public/theme-init.js` and kept in step by `ThemeSync`.
 */
export function useLightweight(): boolean {
  return useUiStore((s) => s.lightweight);
}

/** For code outside React: true when the OS asks for less motion or Lightweight mode is on. */
export function prefersStill(): boolean {
  return (
    useUiStore.getState().lightweight ||
    (typeof matchMedia === 'function' && matchMedia(REDUCED_MOTION).matches)
  );
}

/** Mirrors the mode onto `<html data-lite>`, which turns off every animation, transition and blur in CSS. */
export function applyLiteAttr(on: boolean): void {
  if (on) document.documentElement.dataset.lite = '';
  else delete document.documentElement.dataset.lite;
}
