import { useEffect } from 'react';
import { bendsBackdrop } from './bends';
import { useLenses } from './useLenses';
import './liquid.css';

/** Settings an earlier build of the glass kept in this browser (a frost slider, a design switch); none apply now. */
const RETIRED_KEYS = ['core-glass', 'relay-dark-frost-trial'];

/**
 * Relay's glass: the classic frosted `.glass` (index.css) with two traits of Liquid Glass, the crisp light rim
 * (liquid.css) and, on Chromium, a lens that bends the page at the rounded edge. Rendered by `ThemeSync`, so every
 * app tree has it.
 */
export function GlassSync() {
  const bends = bendsBackdrop();

  useEffect(() => {
    const root = document.documentElement.classList;
    root.toggle('liquid-refract', bends);
    return () => root.remove('liquid-refract');
  }, [bends]);

  useEffect(() => {
    try {
      for (const key of RETIRED_KEYS) localStorage.removeItem(key);
    } catch {
      /* storage blocked: nothing to clear */
    }
  }, []);

  useLenses(bends);
  return null;
}
