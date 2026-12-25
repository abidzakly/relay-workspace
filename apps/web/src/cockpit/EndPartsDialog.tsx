import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export type PartsChoice = 'this' | 'all';

interface Ask {
  name: string;
  total: number;
  /** A chat is deleted, a workspace session ended. */
  chat: boolean;
}

/**
 * Ending (or deleting) the live part of a piece of work with earlier parts: only this part, or every part. Resolves
 * with the pick, or null when cancelled.
 *
 * ```tsx
 * const { choose, choiceDialog } = useEndParts();
 * const pick = await choose({ name, total: 3, chat: false });
 * ```
 */
export function useEndParts() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const resolver = useRef<((v: PartsChoice | null) => void) | null>(null);
  const settle = useCallback((v: PartsChoice | null) => {
    resolver.current?.(v);
    resolver.current = null;
    setAsk(null);
  }, []);
  const choose = useCallback((next: Ask) => {
    resolver.current?.(null);
    setAsk(next);
    return new Promise<PartsChoice | null>((resolve) => {
      resolver.current = resolve;
    });
  }, []);
  return { choose, choiceDialog: <EndPartsDialog ask={ask} onSettle={settle} /> };
}

function EndPartsDialog({
  ask,
  onSettle,
}: {
  ask: Ask | null;
  onSettle: (v: PartsChoice | null) => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={ask !== null} onOpenChange={(o) => !o && onSettle(null)}>
      {ask && (
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-xl normal-case tracking-[-0.02em]">
              {ask.chat
                ? t('cockpit.parts.deleteTitle', { name: ask.name })
                : t('cockpit.parts.endTitle', { name: ask.name })}
            </DialogTitle>
            <DialogDescription>
              {ask.chat
                ? t('cockpit.parts.deleteBody', { total: ask.total })
                : t('cockpit.parts.endBody', { total: ask.total })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:flex-wrap">
            <Button variant="outline" onClick={() => onSettle(null)}>
              {t('shell.confirm.cancel')}
            </Button>
            <Button variant="outline" onClick={() => onSettle('this')} autoFocus>
              {ask.chat ? t('cockpit.parts.deleteThis') : t('cockpit.parts.endThis')}
            </Button>
            <Button variant="destructive" onClick={() => onSettle('all')}>
              {ask.chat
                ? t('cockpit.parts.deleteAll', { total: ask.total })
                : t('cockpit.parts.endAll', { total: ask.total })}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
