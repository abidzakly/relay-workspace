import { ArrowLeft, ArrowLeftRight, BookOpen, FileUp, List, Maximize2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import type { ReaderDoc } from '@relay/shared';
import { Dropdown } from '@/components/Dropdown';
import { DropOverlay } from '@/components/dropzone/DropOverlay';
import { useDropzone } from '@/components/dropzone/useDropzone';
import { PageLoader } from '@/components/loading';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/api';
import { useSplitRatio, useWide } from '@/lib/useSplitRatio';
import { saveReaderPos, useReaderDoc, useReaderList, useUpdateReaderDoc } from '@/lib/readerApi';
import { cn } from '@/lib/utils';
import { setTaskInSource } from './enhance';
import { DocModeSwitch } from './files/ModeSwitch';
import { OriginalView } from './files/OriginalView';
import { READER_ACCEPT, READER_DROP_MAX, useImportReaderFile } from './files/importFile';
import { captionOf, LoadBar, SwitchingChip, TaskLine } from './files/DocLoader';
import { fractionOf, useLoadProgress } from './files/progress';
import { useDocMode, useShownMode } from './files/useDocMode';
import { ReaderActions } from './ReaderActions';
import { ReaderBody, type Heading } from './ReaderBody';
import { useReaderFont, useReaderSize } from './ReaderControls';
import { SelectionBar } from './SelectionBar';
import { useReaderKeys } from './useReaderKeys';

const SPLIT_KEY = 'relay.reader.split';

type Side = 'left' | 'right';

/**
 * Two documents side by side (`?doc=<left>&with=<right>`), each in its own scrolling pane with its own mode: a PDF,
 * Word or Excel original in its layout, or any document as Reader text. Drag the handle to resize (to an edge folds
 * that pane away), arrow keys on it move it, a double click evens the panes. Drop a file on a pane to open it there.
 * Phones show one pane at a time, with tabs.
 */
export function SplitView({
  left,
  right,
  onChange,
  onExit,
}: {
  left: string | null;
  right: string | null;
  onChange: (left: string | null, right: string | null) => void;
  onExit: (keep: string | null) => void;
}) {
  const { t } = useTranslation();
  const wide = useWide();
  const { box, ratio, setRatio, dragging, handle, columns } = useSplitRatio(SPLIT_KEY);
  const [active, setActive] = useState<Side>('left');
  const list = useReaderList();
  const titleOf = (id: string | null) =>
    (id && list.data?.find((d) => d.id === id)?.title) || t('shell.reader.split.empty');

  const cols = wide ? columns : 'minmax(0, 1fr)';
  const pane = (side: Side) => {
    const id = side === 'left' ? left : right;
    const other = side === 'left' ? right : left;
    const hidden = wide ? (side === 'left' ? ratio === 0 : ratio === 1) : active !== side;
    return (
      <Pane
        key={side}
        id={id}
        hidden={hidden}
        active={active === side}
        onActivate={() => setActive(side)}
        onPick={(next) => (side === 'left' ? onChange(next, right) : onChange(left, next))}
        onPickBoth={(here, there) =>
          side === 'left' ? onChange(here, there) : onChange(there, here)
        }
        onClose={() => {
          // An empty pane has nothing to clear: closing it leaves side by side for the other document alone.
          if (id === null) onExit(other);
          else if (side === 'left') onChange(right, null);
          else onChange(left, null);
        }}
        onAlone={() => onExit(id)}
        canClose={id !== null || other !== null}
      />
    );
  };

  return (
    <div className="flex h-[calc(100dvh-9rem)] min-h-96 flex-col gap-3 md:h-[calc(100dvh-5rem)]">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="ghost" onClick={() => onExit(null)}>
          <ArrowLeft className="size-4" /> {t('shell.reader.split.library')}
        </Button>
        <span className="font-mono text-micro tracking-[0.06em] text-muted-foreground uppercase">
          {t('shell.reader.split.title')}
        </span>
        <span className="ml-auto" />
        {wide && (ratio === 0 || ratio === 1) && (
          <Button size="sm" variant="outline" onClick={() => setRatio(0.5)}>
            {t('shell.reader.split.showBoth')}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={() => onChange(right, left)}
          aria-label={t('shell.reader.split.swap')}
          title={t('shell.reader.split.swap')}
        >
          <ArrowLeftRight className="size-4" />
        </Button>
      </div>
      {!wide && (
        <div role="tablist" className="grid grid-cols-2 gap-1">
          {(['left', 'right'] as const).map((side) => (
            <Button
              key={side}
              role="tab"
              size="sm"
              aria-selected={active === side}
              variant={active === side ? 'default' : 'outline'}
              className="min-w-0"
              onClick={() => setActive(side)}
            >
              <span className="truncate">{titleOf(side === 'left' ? left : right)}</span>
            </Button>
          ))}
        </div>
      )}
      <div
        ref={box}
        className={cn('grid min-h-0 flex-1', dragging && 'select-none')}
        style={{ gridTemplateColumns: cols }}
      >
        {pane('left')}
        {wide && (
          <div
            {...handle}
            aria-label={t('shell.reader.split.resize')}
            title={t('shell.reader.split.resizeHint')}
          />
        )}
        {pane('right')}
      </div>
    </div>
  );
}

function Pane({
  id,
  hidden,
  active,
  onActivate,
  onPick,
  onPickBoth,
  onClose,
  onAlone,
  canClose,
}: {
  id: string | null;
  hidden: boolean;
  active: boolean;
  onActivate: () => void;
  onPick: (id: string) => void;
  /** Two files dropped on this pane: the first opens here, the second in the other pane. */
  onPickBoth: (here: string, there: string) => void;
  onClose: () => void;
  onAlone: () => void;
  canClose: boolean;
}) {
  const { t } = useTranslation();
  const list = useReaderList();
  const doc = useReaderDoc(id);
  const imp = useImportReaderFile();
  const picker = useRef<HTMLInputElement>(null);
  const take = (files: File[]) =>
    void imp.runMany(files).then(([here, there]) => {
      if (here && there) onPickBoth(here, there);
      else if (here) onPick(here);
    });
  const dz = useDropzone(
    {
      accept: [...READER_ACCEPT],
      maxFiles: READER_DROP_MAX,
      acceptLabel: t('shell.reader.files.acceptLabel'),
    },
    take,
    imp.setError,
  );

  return (
    <section
      className={cn(
        'relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-surface border bg-background/60',
        active ? 'border-border' : 'border-hairline',
        hidden && 'hidden',
      )}
      onPointerDownCapture={onActivate}
      onFocusCapture={onActivate}
      {...dz.bind}
    >
      <DropOverlay
        drag={dz.drag}
        title={t('shell.reader.split.dropTitle')}
        hint={t('shell.reader.files.dropHint')}
      />
      <header className="flex flex-wrap items-center gap-2 border-b border-hairline bg-card/80 px-3 py-2">
        <div className="min-w-0 flex-1">
          <Dropdown
            value={id}
            onChange={onPick}
            options={(list.data ?? []).map((d) => ({
              value: d.id,
              label: d.title,
              hint: d.file ? t(`shell.reader.files.kind.${d.file.kind}`) : undefined,
            }))}
            label={t('shell.reader.split.pick')}
            placeholder={t('shell.reader.split.pick')}
            icon={BookOpen}
            size="sm"
            width="full"
            searchable
          />
        </div>
        {doc.data && <PaneModeSwitch doc={doc.data} />}
        <input
          ref={picker}
          type="file"
          accept={READER_ACCEPT.join(',')}
          multiple
          className="hidden"
          onChange={(e) => {
            const picked = [...(e.target.files ?? [])].slice(0, READER_DROP_MAX);
            e.target.value = '';
            if (picked.length) take(picked);
          }}
        />
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label={t('shell.upload.openFileButton')}
          title={t('shell.upload.openFileButton')}
          onClick={() => picker.current?.click()}
        >
          <FileUp className="size-4" />
        </Button>
        {id && (
          <Button
            size="icon"
            variant="ghost"
            className="size-8"
            aria-label={t('shell.reader.split.alone')}
            title={t('shell.reader.split.alone')}
            onClick={onAlone}
          >
            <Maximize2 className="size-4" />
          </Button>
        )}
        {canClose && (
          <Button
            size="icon"
            variant="ghost"
            className="size-8"
            aria-label={t('shell.reader.split.close')}
            title={t('shell.reader.split.close')}
            onClick={onClose}
          >
            <X className="size-4" />
          </Button>
        )}
      </header>
      {(imp.busy || imp.error) && (
        <TaskLine
          step={imp.busy}
          error={imp.error}
          className="border-b border-hairline px-3 py-2"
        />
      )}
      {!id ? (
        <EmptyPane onPick={onPick} onOpenFile={() => picker.current?.click()} />
      ) : doc.isError ? (
        <div className="p-4">
          <Alert variant="destructive">
            <AlertDescription>{describeError(doc.error)}</AlertDescription>
          </Alert>
        </div>
      ) : !doc.data ? (
        <PageLoader skeleton="lines" count={3} />
      ) : (
        <PaneBody key={doc.data.id} doc={doc.data} active={active} />
      )}
      {imp.duplicateDialog}
    </section>
  );
}

function PaneModeSwitch({ doc }: { doc: ReaderDoc }) {
  const [mode, setMode] = useDocMode(doc.id);
  if (!doc.file) return null;
  return <DocModeSwitch docId={doc.id} kind={doc.file.kind} mode={mode} onChange={setMode} />;
}

function EmptyPane({
  onPick,
  onOpenFile,
}: {
  onPick: (id: string) => void;
  onOpenFile: () => void;
}) {
  const { t } = useTranslation();
  const list = useReaderList();
  return (
    <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto p-4">
      <div className="grid justify-items-center gap-3 rounded-surface border border-dashed p-8 text-center text-sm text-muted-foreground">
        <BookOpen className="size-6" aria-hidden />
        <p>{t('shell.reader.split.emptyHint')}</p>
        <Button variant="outline" size="sm" onClick={onOpenFile}>
          <FileUp className="size-4" /> {t('shell.upload.openFileButton')}
        </Button>
      </div>
      <ul className="grid gap-1.5">
        {list.data?.map((d) => (
          <li key={d.id}>
            <button
              type="button"
              onClick={() => onPick(d.id)}
              className="flex w-full items-center gap-3 rounded-control border border-hairline bg-card px-3 py-2 text-left text-sm hover:border-border"
            >
              <span className="min-w-0 flex-1 truncate">{d.title}</span>
              <span className="font-mono text-micro text-muted-foreground uppercase">
                {d.file?.kind ?? d.format}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One pane's document: the original or the Reader text, scrolling on its own. */
function PaneBody({ doc, active }: { doc: ReaderDoc; active: boolean }) {
  const { t, i18n } = useTranslation();
  const [mode] = useDocMode(doc.id);
  const { shown, switching } = useShownMode(doc.id, mode);
  const showOriginal = doc.file !== null && shown === 'original';
  const loading = useLoadProgress(doc.id);
  const scroller = useRef<HTMLDivElement>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const onHeadings = useCallback((h: Heading[]) => setHeadings(h), []);
  const toc = useRef<HTMLDetailsElement>(null);
  const textSize = useReaderSize();
  const headFont = useReaderFont();
  const update = useUpdateReaderDoc(doc.id);
  const [p, setP] = useState(0);

  const toggleTask = useCallback(
    (index: number, checked: boolean) => {
      const next = setTaskInSource(doc.body, index, checked);
      if (next !== null) update.mutate({ body: next });
    },
    [doc.body, update],
  );
  useReaderKeys({
    root: showOriginal ? null : root,
    enabled: active && !showOriginal,
    onContents: () => {
      if (!toc.current) return;
      toc.current.open = true;
      toc.current.querySelector<HTMLElement>('button')?.focus();
    },
  });

  // The place in the text is kept as in the single view; an original's place is not.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let restore: number | undefined;
    if (!showOriginal && doc.lastPos > 0.02)
      restore = window.setTimeout(() => {
        el.scrollTop = doc.lastPos * (el.scrollHeight - el.clientHeight);
      }, 150);
    let save: number | undefined;
    let last = doc.lastPos;
    const onScroll = () => {
      const max = el.scrollHeight - el.clientHeight;
      const now = max > 0 ? Math.min(1, el.scrollTop / max) : 0;
      setP(now);
      if (showOriginal) return;
      window.clearTimeout(save);
      save = window.setTimeout(() => {
        if (Math.abs(now - last) < 0.01) return;
        last = now;
        void saveReaderPos(doc.id, Math.round(now * 1000) / 1000);
      }, 1000);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.clearTimeout(restore);
      window.clearTimeout(save);
      el.removeEventListener('scroll', onScroll);
    };
    // Once per document and mode; our own saves must not jump the pane.
  }, [doc.id, showOriginal]);

  const jump = (h: Heading) => {
    root
      ?.querySelector(`#${CSS.escape(h.id)}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (toc.current) toc.current.open = false;
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {loading ? (
        <LoadBar
          fraction={fractionOf(loading)}
          label={captionOf(t, i18n.language, doc.file?.kind ?? 'text', loading)}
          className="absolute inset-x-0 top-0 z-10"
        />
      ) : (
        <div
          aria-hidden
          className="absolute inset-x-0 top-0 z-10 h-0.5 origin-left bg-primary transition-transform duration-150"
          style={{ transform: `scaleX(${p})` }}
        />
      )}
      {switching && <SwitchingChip label={t('shell.reader.loading.text')} />}
      {!showOriginal && headings.length > 1 && (
        <details ref={toc} className="absolute top-2 right-3 z-20">
          <summary className="flex h-7 cursor-pointer list-none items-center gap-1 rounded-control border bg-card px-2 text-xs shadow-float">
            <List className="size-3.5" /> {t('shell.reader.contents')}
          </summary>
          <div className="absolute right-0 mt-1 grid max-h-[50vh] w-64 gap-0.5 overflow-y-auto rounded-surface border bg-card p-2 text-sm shadow-float">
            {headings.map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => jump(h)}
                className={cn(
                  'truncate rounded-control px-2 py-1 text-left text-muted-foreground hover:bg-muted hover:text-foreground',
                  h.level >= 3 && 'pl-5 text-xs',
                )}
              >
                {h.text}
              </button>
            ))}
          </div>
        </details>
      )}
      <div
        ref={scroller}
        aria-busy={switching || undefined}
        className={cn(
          'min-h-0 flex-1 overflow-y-auto px-3 pt-4 transition-opacity duration-200 md:px-5',
          switching && 'opacity-45',
        )}
      >
        {showOriginal ? (
          <div ref={setRoot}>
            <OriginalView doc={doc} />
            {doc.file?.kind !== 'xlsx' && (
              <SelectionBar root={root} docId={doc.id} title={doc.title} />
            )}
          </div>
        ) : (
          <article
            ref={setRoot}
            className="mx-auto min-w-0 pb-24"
            data-font={headFont.font}
            style={{ '--reader-size': textSize.value } as CSSProperties}
          >
            <ReaderBody body={doc.body} format={doc.format} onHeadings={onHeadings} />
            {update.isError && (
              <p role="alert" className="mt-4 text-sm text-destructive">
                {t('shell.reader.actions.taskSaveFailed', { message: describeError(update.error) })}
              </p>
            )}
            <ReaderActions root={root} docId={doc.id} onToggleTask={toggleTask} />
            <SelectionBar root={root} docId={doc.id} title={doc.title} />
          </article>
        )}
      </div>
    </div>
  );
}
