import { CopyCheck, FileText, RefreshCw, SkipForward } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ReaderDocSummary } from '@relay/shared';
import { TimeAgo } from '@/components/TimeAgo';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import '@/components/runBranch/runBranch.css';

export type DuplicateChoice = 'replace' | 'skip';

interface Ask {
  fileName: string;
  existing: ReaderDocSummary;
  /** "2 of 2" when several dropped files are already in the library. */
  place: { n: number; of: number } | null;
}

/**
 * Asks what to do with a file the library already holds: replace the document's text (and original) with the new
 * file, or skip it and open the one already there. Closing the dialog skips. The look is the Branches dialogs': a
 * warm-toned hero over the choice.
 */
export function useDuplicateAsk() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const resolver = useRef<((c: DuplicateChoice) => void) | null>(null);

  const settle = useCallback((c: DuplicateChoice) => {
    resolver.current?.(c);
    resolver.current = null;
    setAsk(null);
  }, []);

  const askDuplicate = useCallback((next: Ask) => {
    resolver.current?.('skip');
    setAsk(next);
    return new Promise<DuplicateChoice>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const duplicateDialog = <DuplicateDialog ask={ask} onSettle={settle} />;
  return { askDuplicate, duplicateDialog };
}

function DuplicateDialog({
  ask,
  onSettle,
}: {
  ask: Ask | null;
  onSettle: (c: DuplicateChoice) => void;
}) {
  const { t } = useTranslation();
  const d = ask?.existing;
  return (
    <Dialog open={ask !== null} onOpenChange={(o) => !o && onSettle('skip')}>
      {ask && d && (
        <DialogContent className="rb-dialog max-w-lg gap-0 p-0 sm:p-0" data-tone="warn">
          <div className="rb-hero">
            <div className="rb-hero-glow" aria-hidden />
            <div className="rb-hero-grid" aria-hidden />
            <div className="relative flex items-start gap-4">
              <span className="rb-beacon" aria-hidden>
                <span className="rb-beacon-core">
                  <CopyCheck className="size-6" />
                </span>
              </span>
              <div className="grid min-w-0 gap-2 pt-0.5">
                <p className="type-micro rb-eyebrow">
                  {ask.place
                    ? t('shell.reader.duplicate.eyebrowOf', ask.place)
                    : t('shell.reader.duplicate.eyebrow')}
                </p>
                <DialogTitle className="text-xl wrap-anywhere sm:text-2xl">
                  {ask.fileName}
                </DialogTitle>
                <DialogDescription className="text-sm text-muted-foreground">
                  {t('shell.reader.duplicate.description')}
                </DialogDescription>
              </div>
            </div>
          </div>

          <div className="grid gap-3 p-5 sm:px-8 sm:py-6">
            <div className="flex items-center gap-3 rounded-surface border border-hairline bg-card px-4 py-3">
              <FileText aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <div className="grid min-w-0 flex-1 gap-1">
                <span className="truncate font-medium">{d.title}</span>
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-micro text-muted-foreground uppercase">
                  <Badge variant="outline">
                    {d.file
                      ? t(`shell.reader.files.kind.${d.file.kind}`)
                      : d.format === 'md'
                        ? t('shell.reader.markdown')
                        : t('shell.reader.text')}
                  </Badge>
                  {d.lastPos > 0.02 && (
                    <span>{t('shell.reader.percentRead', { n: Math.round(d.lastPos * 100) })}</span>
                  )}
                  <TimeAgo at={d.updatedAt} />
                </span>
              </div>
            </div>
            <ul className="grid gap-1.5 text-sm text-muted-foreground">
              <li className="flex gap-2">
                <RefreshCw aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                {t('shell.reader.duplicate.replaceHint')}
              </li>
              <li className="flex gap-2">
                <SkipForward aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                {t('shell.reader.duplicate.skipHint')}
              </li>
            </ul>
          </div>

          <DialogFooter className="rb-footer">
            <Button variant="outline" onClick={() => onSettle('skip')}>
              <SkipForward className="size-4" /> {t('shell.reader.duplicate.skip')}
            </Button>
            <Button onClick={() => onSettle('replace')} autoFocus>
              <RefreshCw className="size-4" /> {t('shell.reader.duplicate.replace')}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
