import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { DocLoader } from './DocLoader';
import { reportLoad, useLoadProgress } from './progress';
import { useWidth } from './useWidth';

/**
 * A Word document in its own layout: docx-preview lays out its pages (fonts, margins, tables, images, headers and
 * footers) as HTML. Pages wider than the pane are scaled down to fit, never up.
 */
export function DocxPages({ id, data }: { id: string; data: ArrayBuffer }) {
  const { t } = useTranslation();
  const progress = useLoadProgress(id);
  const [ready, setReady] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const styles = useRef<HTMLDivElement>(null);
  const width = useWidth(host);
  const [natural, setNatural] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    const el = body.current;
    const st = styles.current;
    if (!el || !st) return;
    setReady(false);
    reportLoad(id, { stage: 'parse' });
    void import('docx-preview')
      .then(({ renderAsync }) => {
        if (!gone) reportLoad(id, { stage: 'layout' });
        return renderAsync(new Blob([data]), el, st, {
          className: 'docx',
          inWrapper: true,
          breakPages: true,
          renderComments: false,
          renderChanges: false,
          useBase64URL: true,
        });
      })
      .then(() => {
        if (gone) return;
        setReady(true);
        reportLoad(id, null);
        const wrapper = el.querySelector<HTMLElement>('.docx-wrapper');
        setNatural(
          wrapper
            ? Math.max(...[...wrapper.children].map((c) => (c as HTMLElement).offsetWidth))
            : 0,
        );
      })
      .catch((e: unknown) => {
        if (gone) return;
        reportLoad(id, null);
        setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      gone = true;
      reportLoad(id, null);
      el.replaceChildren();
      st.replaceChildren();
    };
  }, [id, data]);

  const zoom = natural > 0 && width > 0 ? Math.min(1, (width - 32) / natural) : 1;
  return (
    <div ref={host} className="reader-docx relative min-w-0 pb-16">
      {error ? (
        <p className="p-6 text-sm text-destructive">
          {t('shell.reader.files.openFailed', { message: error })}
        </p>
      ) : (
        !ready && (
          <DocLoader shape="docx" progress={progress ?? { stage: 'parse' }} aspect={1 / 1.414} />
        )
      )}
      <div ref={styles} hidden />
      {/* Laid out out of sight while it renders (its width is measured), then faded in. */}
      <div
        ref={body}
        style={{ zoom }}
        className={cn(
          'transition-opacity duration-300',
          ready
            ? 'opacity-100'
            : 'pointer-events-none invisible absolute inset-x-0 top-0 opacity-0',
        )}
      />
    </div>
  );
}
