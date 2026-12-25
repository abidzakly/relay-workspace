import { BookOpenText, FileImage } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReaderFileKind } from '@relay/shared';
import { useTranslation } from 'react-i18next';
import { Spinner } from '@/components/loading';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useLoadProgress } from './progress';
import type { DocMode } from './useDocMode';

/**
 * Original layout or Reader text, for a document kept with its PDF / Word / Excel file. While the chosen side is still
 * being made ready (downloaded, read, laid out, or set as text) its button carries the loader in place of its icon.
 */
export function DocModeSwitch({
  docId,
  kind,
  mode,
  onChange,
}: {
  docId: string;
  kind: ReaderFileKind;
  mode: DocMode;
  onChange: (m: DocMode) => void;
}) {
  const { t } = useTranslation();
  const progress = useLoadProgress(docId);
  const busySide: DocMode | null = progress
    ? progress.stage === 'text'
      ? 'text'
      : 'original'
    : null;
  // A quick switch never flickers the loader in.
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!busySide) return setLate(false);
    const id = window.setTimeout(() => setLate(true), 120);
    return () => window.clearTimeout(id);
  }, [busySide]);
  return (
    <div className="flex gap-1" role="radiogroup" aria-label={t('shell.reader.files.modeLabel')}>
      {(['original', 'text'] as const).map((m) => {
        const busy = late && busySide === m && mode === m;
        const Icon = m === 'original' ? FileImage : BookOpenText;
        return (
          <Button
            key={m}
            size="sm"
            variant={mode === m ? 'default' : 'outline'}
            role="radio"
            aria-checked={mode === m}
            aria-busy={busy || undefined}
            className={cn(busy && 'cursor-progress')}
            title={
              m === 'original'
                ? t('shell.reader.files.originalHint', {
                    kind: t(`shell.reader.files.kind.${kind}`),
                  })
                : t('shell.reader.files.textHint')
            }
            onClick={() => onChange(m)}
          >
            {busy ? <Spinner className="size-4" /> : <Icon className="size-4" />}
            {m === 'original' ? t('shell.reader.files.original') : t('shell.reader.files.text')}
          </Button>
        );
      })}
    </div>
  );
}
