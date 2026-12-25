import { useCallback, useDeferredValue, useEffect } from 'react';
import { create } from 'zustand';
import { clearLoad, reportLoad } from './progress';

export type DocMode = 'original' | 'text';

const KEY = 'relay.reader.mode';

const read = (): Record<string, DocMode> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, DocMode>;
  } catch {
    return {};
  }
};

/** One store, so the switch in a pane's header and the pane's body change together. */
const useModes = create<{
  modes: Record<string, DocMode>;
  set: (id: string, m: DocMode) => void;
}>()((set) => ({
  modes: read(),
  set: (id, m) =>
    set((s) => {
      const modes = { ...s.modes, [id]: m };
      try {
        localStorage.setItem(KEY, JSON.stringify(modes));
      } catch {
        // Private mode: the choice holds until the page reloads.
      }
      return { modes };
    }),
}));

/**
 * How a document with an original file is shown: its own layout (`original`, the default) or its text in the Reader
 * (`text`). Remembered per document in this browser.
 */
export function useDocMode(id: string | null): [DocMode, (m: DocMode) => void] {
  const mode = useModes((s) => (id ? s.modes[id] : undefined)) ?? 'original';
  const setMode = useModes((s) => s.set);
  const choose = useCallback((m: DocMode) => id && setMode(id, m), [id, setMode]);
  return [mode, choose];
}

/**
 * The mode to draw now. It follows `mode` through `useDeferredValue`: React draws the new side in the background while
 * the old one stays on screen, so a long text never freezes the page on a blank. `switching` is true meanwhile; a
 * switch to the text reports the `text` step, which the mode switch and the pane bar show.
 */
export function useShownMode(id: string, mode: DocMode): { shown: DocMode; switching: boolean } {
  const shown = useDeferredValue(mode);
  const switching = shown !== mode;
  useEffect(() => {
    if (switching && mode === 'text') reportLoad(id, { stage: 'text' });
    else clearLoad(id, 'text');
  }, [id, switching, mode]);
  useEffect(() => () => clearLoad(id, 'text'), [id]);
  return { shown, switching };
}
