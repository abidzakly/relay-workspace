import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './dialog';

export interface ConfirmOptions {
  title: ReactNode;
  description?: ReactNode;
  /** The action button's text. Defaults to "Confirm". */
  confirmLabel?: ReactNode;
  /** Discards or deletes something: the action button turns red. */
  destructive?: boolean;
}

/**
 * The app's confirm step, in place of `window.confirm`: themed, translated, and it does not block the page.
 *
 * ```tsx
 * const { confirm, confirmDialog } = useConfirm();
 * if (await confirm({ title: t('…'), destructive: true })) remove();
 * return <>{…}{confirmDialog}</>;
 * ```
 */
export function useConfirm() {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const settle = useCallback((ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setOpts(null);
  }, []);

  const confirm = useCallback((next: ConfirmOptions) => {
    resolver.current?.(false);
    setOpts(next);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const confirmDialog = <ConfirmDialog opts={opts} onSettle={settle} />;
  return { confirm, confirmDialog };
}

function ConfirmDialog({
  opts,
  onSettle,
}: {
  opts: ConfirmOptions | null;
  onSettle: (ok: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={opts !== null} onOpenChange={(o) => !o && onSettle(false)}>
      {opts && (
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-xl normal-case tracking-[-0.02em]">
              {opts.title}
            </DialogTitle>
            {opts.description && <DialogDescription>{opts.description}</DialogDescription>}
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => onSettle(false)}>
              {t('shell.confirm.cancel')}
            </Button>
            <Button
              variant={opts.destructive ? 'destructive' : 'default'}
              onClick={() => onSettle(true)}
              autoFocus
            >
              {opts.confirmLabel ?? t('shell.confirm.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
