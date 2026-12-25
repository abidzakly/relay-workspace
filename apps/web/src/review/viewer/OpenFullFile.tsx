import { Maximize2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { DiffFile } from '@relay/shared';
import { useViewerSource } from './source';
import { openCodeViewer } from './store';

/** A diff file header's "Full file" button: opens the file in the code viewer. Shown where the page knows its MR. */
export function OpenFullFile({ file }: { file: DiffFile }) {
  const { t } = useTranslation();
  const source = useViewerSource();
  if (!source || file.binary) return null;
  const deleted = file.kind === 'deleted';
  return (
    <button
      type="button"
      className="rv-viewed"
      onClick={() =>
        openCodeViewer(source, file.path, {
          oldPath: file.oldPath,
          ...(deleted ? { side: 'old' as const } : {}),
        })
      }
      title={t('viewer.openFullAria', { path: file.path })}
      aria-label={t('viewer.openFullAria', { path: file.path })}
    >
      <Maximize2 className="size-4" aria-hidden />
      <span className="hidden md:inline">{t('viewer.openFull')}</span>
    </button>
  );
}
