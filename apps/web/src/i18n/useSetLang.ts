import { useCallback } from 'react';
import { useSaveGlobal } from '@/lib/settingsApi';
import { useUiStore, type Lang } from '@/store/ui';

/**
 * Switches the UI language and saves it as Settings' AI language, so AI answers and agent sessions (background ones
 * included) use it too. A failed save never blocks the UI switch.
 */
export function useSetLang(): (lang: Lang) => void {
  const setLang = useUiStore((s) => s.setLang);
  const { mutate } = useSaveGlobal();
  return useCallback(
    (lang: Lang) => {
      setLang(lang);
      mutate(
        { patch: (current) => ({ ...current, aiLanguage: lang }) },
        { onError: (e) => console.warn('saving the AI language failed', e) },
      );
    },
    [setLang, mutate],
  );
}
