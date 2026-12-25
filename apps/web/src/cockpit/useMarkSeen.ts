import { useEffect } from 'react';
import { markSessionSeen, type SessionView } from '@/lib/sessionApi';
import { helperState } from './Helper';

/** Sent already (by session id), so a refresh that has not caught up yet does not send it twice. */
const sent = new Set<string>();

/**
 * Tells the server the open session's finished turn has been looked at: the helper turns idle and no "finished"
 * notice follows. Only while the window is in view and focused; otherwise it waits for the person to come back.
 */
export function useMarkSeen(open: SessionView | null): void {
  const id = open && helperState(open) === 'done' ? open.id : null;
  useEffect(() => {
    if (!id) return;
    const send = () => {
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
      if (sent.has(id)) return;
      sent.add(id);
      void markSessionSeen(id)
        .catch(() => undefined)
        // A later turn of the same session is seen again.
        .finally(() => setTimeout(() => sent.delete(id), 5_000));
    };
    send();
    window.addEventListener('focus', send);
    document.addEventListener('visibilitychange', send);
    return () => {
      window.removeEventListener('focus', send);
      document.removeEventListener('visibilitychange', send);
    };
  }, [id]);
}
