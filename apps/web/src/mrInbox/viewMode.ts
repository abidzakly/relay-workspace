import { useCallback, useState } from 'react';

export const INBOX_VIEWS = ['list', 'lanes'] as const;
export type InboxView = (typeof INBOX_VIEWS)[number];

const KEY = 'relay.mrInbox.view';

/** The list's look (List or Lanes), kept per browser. */
export function useInboxView(): [InboxView, (v: InboxView) => void] {
  const [view, setView] = useState<InboxView>(() => {
    try {
      const v = localStorage.getItem(KEY);
      return (INBOX_VIEWS as readonly string[]).includes(v ?? '') ? (v as InboxView) : 'list';
    } catch {
      return 'list';
    }
  });
  const set = useCallback((v: InboxView) => {
    setView(v);
    try {
      localStorage.setItem(KEY, v);
    } catch {
      // Private mode: the choice lasts for this visit only.
    }
  }, []);
  return [view, set];
}
