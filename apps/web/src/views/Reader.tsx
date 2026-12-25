import {
  ArrowLeft,
  BookOpen,
  Check,
  CheckSquare,
  Columns2,
  Download,
  FileUp,
  List,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type RefObject,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { useSearchParams } from 'react-router';
import {
  readerFileKindOf,
  readerTitleOf,
  READER_BODY_MAX,
  type ReaderDoc,
  type ReaderDocSummary,
  type ReaderFormat,
} from '@relay/shared';
import { DropOverlay } from '@/components/dropzone/DropOverlay';
import { useDropzone } from '@/components/dropzone/useDropzone';
import { PageTitle } from '@/components/PageTitle';
import { TimeAgo } from '@/components/TimeAgo';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { describeError } from '@/lib/api';
import {
  readerFileUrl,
  saveReaderPos,
  useCreateReaderDoc,
  useDeleteReaderDoc,
  useDeleteReaderDocs,
  useReaderDoc,
  useReaderList,
  useUpdateReaderDoc,
} from '@/lib/readerApi';
import { cn } from '@/lib/utils';
import { ReaderBody, type Heading } from '@/reader/ReaderBody';
import {
  ReaderFontSwitch,
  ReaderSizeSwitch,
  useReaderFont,
  useReaderSize,
} from '@/reader/ReaderControls';
import { useActiveHeading } from '@/reader/useActiveHeading';
import { ReaderActions } from '@/reader/ReaderActions';
import { SelectionBar } from '@/reader/SelectionBar';
import { setTaskInSource } from '@/reader/enhance';
import { useReaderKeys } from '@/reader/useReaderKeys';
import { PageLoader, Spinner } from '@/components/loading';
import { BOTTOM_BAR } from '@/components/FloatingThemeSwitch';
import '@/components/branches/branches.css';
import { DocModeSwitch } from '@/reader/files/ModeSwitch';
import { OriginalView } from '@/reader/files/OriginalView';
import { READER_ACCEPT, READER_DROP_MAX, useImportReaderFile } from '@/reader/files/importFile';
import { captionOf, LoadBar, SwitchingChip, TaskLine } from '@/reader/files/DocLoader';
import { fractionOf, useLoadProgress } from '@/reader/files/progress';
import { useDocMode, useShownMode } from '@/reader/files/useDocMode';
import { SplitView } from '@/reader/SplitView';

const NO_HEADINGS: Heading[] = [];

/** About 230 words a minute, 6 characters a word. */
const minutesOf = (chars: number) => Math.max(1, Math.round(chars / 6 / 230));

const formatOf = (name: string): ReaderFormat =>
  /\.(md|markdown|mdx)$/i.test(name) ? 'md' : 'txt';

/** The badge for a document's kind: its original file's, else Markdown or text. */
function KindBadge({ d }: { d: ReaderDocSummary }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline">
      {d.file
        ? t(`shell.reader.files.kind.${d.file.kind}`)
        : d.format === 'md'
          ? t('shell.reader.markdown')
          : t('shell.reader.text')}
    </Badge>
  );
}

/**
 * Reader: a library of documents kept on the server, read in one calm column with a table of contents, highlighted
 * code (Wake and Dream) and the place you left off. Markdown and text are read as they are; a PDF, Word or Excel file
 * keeps its original (shown in its own layout) beside its text. `?doc=<id>` opens one, `?doc=<a>&with=<b>` two side
 * by side.
 */
export function Reader() {
  const [params, setParams] = useSearchParams();
  const id = params.get('doc');
  const open = (next: string | null) => setParams(next ? { doc: next } : {});
  const split = (left: string | null, right: string | null) =>
    setParams({ doc: left ?? '', with: right ?? '' });
  if (params.has('with'))
    return (
      <SplitView
        left={id || null}
        right={params.get('with') || null}
        onChange={split}
        onExit={open}
      />
    );
  return id ? (
    <ReadView id={id} onBack={() => open(null)} onSplit={() => split(id, null)} />
  ) : (
    <Library
      onOpen={(ids) => (ids.length > 1 ? split(ids[0]!, ids[1]!) : open(ids[0] ?? null))}
      onSplit={() => split(null, null)}
    />
  );
}

/** `onOpen` with one id reads it; with two, opens them side by side. */
function Library({ onOpen, onSplit }: { onOpen: (ids: string[]) => void; onSplit: () => void }) {
  const list = useReaderList();
  const remove = useDeleteReaderDoc();
  const removeMany = useDeleteReaderDocs();
  const [composing, setComposing] = useState(false);
  const { t } = useTranslation();
  const { confirm, confirmDialog } = useConfirm();
  // Select mode, as on Branches: tick documents (shift-click for a range), then delete or open them together.
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const anchor = useRef<string | null>(null);
  const docs = list.data ?? [];
  const stopSelecting = useCallback(() => {
    setSelecting(false);
    setSelected(new Set());
    anchor.current = null;
  }, []);
  // Documents gone from the list (deleted elsewhere) leave the selection.
  useEffect(() => {
    const ids = new Set(docs.map((d) => d.id));
    setSelected((cur) => {
      const next = new Set([...cur].filter((id) => ids.has(id)));
      return next.size === cur.size ? cur : next;
    });
  }, [docs]);
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"], [role="alertdialog"]'))
        stopSelecting();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selecting, stopSelecting]);
  const toggle = (id: string, range: boolean) => {
    setSelected((cur) => {
      const next = new Set(cur);
      const from = anchor.current ? docs.findIndex((d) => d.id === anchor.current) : -1;
      const to = docs.findIndex((d) => d.id === id);
      if (range && from >= 0 && to >= 0) {
        const on = !cur.has(id);
        for (const d of docs.slice(Math.min(from, to), Math.max(from, to) + 1))
          if (on) next.add(d.id);
          else next.delete(d.id);
      } else if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    anchor.current = id;
  };
  const allSelected = docs.length > 0 && docs.every((d) => selected.has(d.id));
  const deleteSelected = () => {
    const ids = [...selected];
    const titles = docs.filter((d) => selected.has(d.id)).map((d) => d.title);
    void confirm({
      title: t('shell.reader.select.deleteTitle', { count: ids.length }),
      description: (
        <>
          {t('shell.reader.select.deleteDescription', { count: ids.length })}
          <span className="mt-2 block max-h-40 overflow-y-auto font-mono text-micro text-muted-foreground">
            {titles.map((title) => (
              <span key={title} className="block truncate">
                {title}
              </span>
            ))}
          </span>
        </>
      ),
      confirmLabel: t('shell.reader.select.deleteConfirm', { count: ids.length }),
      destructive: true,
    }).then(
      (ok) =>
        ok &&
        removeMany.mutate(ids, {
          onSuccess: (failed) => {
            if (failed === 0) stopSelecting();
          },
        }),
    );
  };
  const imp = useImportReaderFile();
  const dz = useDropzone(
    {
      accept: [...READER_ACCEPT],
      maxFiles: READER_DROP_MAX,
      acceptLabel: t('shell.reader.files.acceptLabel'),
      // The New form has its own drop area; one overlay at a time.
      disabled: composing,
    },
    (files) => void imp.runMany(files).then((ids) => ids.length > 0 && onOpen(ids)),
    imp.setError,
  );
  return (
    <div className="relative mx-auto grid w-full max-w-3xl gap-6" {...dz.bind}>
      <DropOverlay
        drag={dz.drag}
        title={t('shell.dropzone.openFile')}
        hint={t('shell.reader.files.dropHint')}
      />
      <PageTitle
        accent={
          <div className="flex gap-2">
            {docs.length > 0 && (
              <Button
                size="sm"
                variant={selecting ? 'default' : 'outline'}
                aria-pressed={selecting}
                onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
              >
                <CheckSquare className="size-4" />{' '}
                {selecting ? t('shell.reader.select.done') : t('shell.reader.select.start')}
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={onSplit} disabled={!list.data?.length}>
              <Columns2 className="size-4" /> {t('shell.reader.split.open')}
            </Button>
            <Button size="sm" onClick={() => setComposing((c) => !c)}>
              <Plus className="size-4" /> {t('shell.reader.new')}
            </Button>
          </div>
        }
      >
        Reader
      </PageTitle>
      <TaskLine step={imp.busy} error={imp.error} />
      {composing && (
        <NewDoc
          onCreated={(ids) => {
            setComposing(false);
            onOpen(ids);
          }}
          onCancel={() => setComposing(false)}
        />
      )}
      {list.isError && (
        <Alert variant="destructive">
          <AlertDescription>{describeError(list.error)}</AlertDescription>
        </Alert>
      )}
      {list.data?.length === 0 && !composing && (
        <div className="grid justify-items-center gap-3 rounded-surface border border-dashed p-10 text-center text-sm text-muted-foreground">
          <BookOpen className="size-6" aria-hidden />
          <p>{t('shell.reader.emptyLibrary')}</p>
          <Button variant="outline" onClick={() => setComposing(true)}>
            <Plus className="size-4" /> {t('shell.reader.newDocument')}
          </Button>
        </div>
      )}
      {selecting && docs.length > 0 && (
        <div className="-mb-3 flex items-center gap-2 text-sm text-muted-foreground">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setSelected(allSelected ? new Set() : new Set(docs.map((d) => d.id)))}
          >
            {allSelected ? t('shell.reader.select.none') : t('shell.reader.select.all')}
          </Button>
          <span className="text-xs">{t('shell.reader.select.rangeHint')}</span>
        </div>
      )}
      <ul className="grid gap-2">
        {list.data?.map((d) => (
          <li
            key={d.id}
            data-selected={selected.has(d.id) || undefined}
            className={cn(
              'group relative flex items-center gap-3 overflow-hidden rounded-surface border border-hairline bg-card px-5 py-4 transition-colors hover:border-border',
              selected.has(d.id) && 'border-foreground/40 bg-muted/40',
            )}
          >
            {selecting && (
              <button
                type="button"
                role="checkbox"
                aria-checked={selected.has(d.id)}
                aria-label={t('shell.reader.select.one', { title: d.title })}
                title={t('shell.reader.select.rangeHint')}
                className="br-select self-center"
                onClick={(e) => toggle(d.id, e.shiftKey)}
              >
                {selected.has(d.id) && <Check className="size-3" />}
              </button>
            )}
            <button
              type="button"
              onClick={(e) => (selecting ? toggle(d.id, e.shiftKey) : onOpen([d.id]))}
              aria-pressed={selecting ? selected.has(d.id) : undefined}
              className="grid min-w-0 flex-1 gap-1.5 text-left select-none focus-visible:outline-none"
            >
              <span className="truncate font-accent text-2xl leading-tight tracking-[-0.01em]">
                {d.title}
              </span>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-micro text-muted-foreground uppercase">
                <KindBadge d={d} />
                <span>{t('shell.reader.minutes', { count: minutesOf(d.size) })}</span>
                {d.lastPos > 0.02 && (
                  <span>{t('shell.reader.percentRead', { n: Math.round(d.lastPos * 100) })}</span>
                )}
                <TimeAgo at={d.updatedAt} />
              </span>
            </button>
            {d.lastPos > 0.02 && (
              <span
                aria-hidden
                className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-foreground/70"
                style={{ transform: `scaleX(${Math.min(1, d.lastPos)})` }}
              />
            )}
            {!selecting && (
              <Button
                size="icon"
                variant="ghost"
                aria-label={t('shell.reader.deleteTitle', { title: d.title })}
                disabled={remove.isPending}
                onClick={() => {
                  void confirm({
                    title: t('shell.reader.deleteTitle', { title: d.title }),
                    description: t('shell.reader.deleteDescription'),
                    confirmLabel: t('shell.reader.delete'),
                    destructive: true,
                  }).then((ok) => ok && remove.mutate(d.id));
                }}
              >
                <Trash2 className="size-4" />
              </Button>
            )}
          </li>
        ))}
      </ul>
      {selecting && selected.size > 0 && (
        <div
          className="br-bulkbar"
          {...BOTTOM_BAR}
          role="region"
          aria-label={t('shell.reader.select.barLabel')}
        >
          <span className="text-sm">
            {t('shell.reader.select.count', { count: selected.size })}
          </span>
          {removeMany.data !== undefined && removeMany.data > 0 && (
            <span role="alert" className="text-sm text-destructive">
              {t('shell.reader.select.someFailed', { count: removeMany.data })}
            </span>
          )}
          <span className="flex-1" />
          <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
            <X className="size-4" /> {t('shell.reader.select.clear')}
          </Button>
          {selected.size === 2 && (
            <Button variant="outline" size="sm" onClick={() => onOpen([...selected])}>
              <Columns2 className="size-4" /> {t('shell.reader.split.open')}
            </Button>
          )}
          <Button
            variant="destructive"
            size="sm"
            disabled={removeMany.isPending}
            onClick={deleteSelected}
          >
            {removeMany.isPending ? <Spinner className="size-4" /> : <Trash2 className="size-4" />}{' '}
            {t('shell.reader.select.delete')}
          </Button>
        </div>
      )}
      {confirmDialog}
      {imp.duplicateDialog}
    </div>
  );
}

function NewDoc({
  onCreated,
  onCancel,
}: {
  /** One id to read it, two to open them side by side. */
  onCreated: (ids: string[]) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const create = useCreateReaderDoc();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [format, setFormat] = useState<ReaderFormat>('md');
  const [fileError, setFileError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const imp = useImportReaderFile();

  const load = (files: File[]) => {
    const f = files[0];
    if (!f) return;
    // Two files, or a PDF, Word or Excel file, are saved straight away: the text is taken out, an original kept
    // beside it. One text file fills the form, to be looked over first.
    if (files.length > 1 || readerFileKindOf(f.name)) {
      setFileError(null);
      void imp.runMany(files).then((ids) => ids.length > 0 && onCreated(ids));
      return;
    }
    if (f.size > READER_BODY_MAX) {
      setFileError(t('shell.upload.readerTooLarge'));
      return;
    }
    setFileError(null);
    void f.text().then((text) => {
      setBody(text);
      setFormat(formatOf(f.name));
      setTitle((cur) => cur || readerTitleOf(text, f.name.replace(/\.[^.]+$/, '')));
    });
  };
  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = [...(e.target.files ?? [])].slice(0, READER_DROP_MAX);
    e.target.value = '';
    load(picked);
  };
  const dz = useDropzone(
    {
      accept: [...READER_ACCEPT],
      maxFiles: READER_DROP_MAX,
      acceptLabel: t('shell.reader.files.acceptLabel'),
    },
    load,
    setFileError,
  );

  const save = () =>
    create.mutate(
      { title: title.trim() || readerTitleOf(body), format, body },
      { onSuccess: (d) => onCreated([d.id]) },
    );

  return (
    <div className="relative grid gap-3 rounded-surface border bg-card p-4" {...dz.bind}>
      <DropOverlay
        drag={dz.drag}
        title={t('shell.dropzone.openFile')}
        hint={t('shell.reader.files.dropHint')}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t('shell.reader.titlePlaceholder')}
          className="min-w-0 flex-1"
        />
        <input
          ref={file}
          type="file"
          accept={READER_ACCEPT.join(',')}
          multiple
          className="hidden"
          onChange={onFile}
        />
        <Button variant="outline" onClick={() => file.current?.click()}>
          <FileUp className="size-4" /> {t('shell.upload.openFileButton')}
        </Button>
      </div>
      <Textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder={t('shell.reader.bodyPlaceholder')}
        className="min-h-48 font-mono text-sm"
      />
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1" role="radiogroup" aria-label={t('shell.reader.format')}>
          {(['md', 'txt'] as const).map((f) => (
            <Button
              key={f}
              size="sm"
              variant={format === f ? 'default' : 'outline'}
              role="radio"
              aria-checked={format === f}
              onClick={() => setFormat(f)}
            >
              {f === 'md' ? t('shell.reader.markdown') : t('shell.reader.plainText')}
            </Button>
          ))}
        </div>
        <span className="ml-auto" />
        <Button variant="ghost" onClick={onCancel}>
          {t('shell.reader.cancel')}
        </Button>
        <Button disabled={!body.trim() || create.isPending || imp.busy !== null} onClick={save}>
          {t('shell.reader.saveAndRead')}
        </Button>
      </div>
      <TaskLine step={imp.busy} error={null} />
      {(fileError || imp.error || create.isError) && (
        <p className="text-sm text-destructive">
          {fileError ?? imp.error ?? describeError(create.error)}
        </p>
      )}
      {imp.duplicateDialog}
    </div>
  );
}

/** 0–1 of the page scrolled. */
const scrolled = () => {
  const max = document.documentElement.scrollHeight - window.innerHeight;
  return max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
};

function ReadView({
  id,
  onBack,
  onSplit,
}: {
  id: string;
  onBack: () => void;
  onSplit: () => void;
}) {
  const doc = useReaderDoc(id);
  const [mode, setMode] = useDocMode(id);
  const { shown, switching } = useShownMode(id, mode);
  const loading = useLoadProgress(id);
  const [editing, setEditing] = useState(false);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const onHeadings = useCallback((h: Heading[]) => setHeadings(h), []);
  const active = useActiveHeading(editing ? NO_HEADINGS : headings);
  const textSize = useReaderSize();
  const headFont = useReaderFont();
  const { t, i18n } = useTranslation();
  const [article, setArticle] = useState<HTMLElement | null>(null);
  const toc = useRef<HTMLElement>(null);
  const mobileToc = useRef<HTMLDetailsElement>(null);
  const update = useUpdateReaderDoc(id);
  const body = doc.data?.body;

  const toggleTask = useCallback(
    (index: number, checked: boolean) => {
      if (body === undefined) return;
      const next = setTaskInSource(body, index, checked);
      if (next !== null) update.mutate({ body: next });
    },
    [body, update],
  );
  const openContents = useCallback(() => {
    const desktop = toc.current;
    if (desktop && desktop.offsetParent !== null) {
      (
        desktop.querySelector<HTMLElement>('a[aria-current]') ?? desktop.querySelector('a')
      )?.focus();
      return;
    }
    const details = mobileToc.current;
    if (!details) return;
    details.open = true;
    details.querySelector<HTMLElement>('a')?.focus();
  }, []);
  useReaderKeys({ root: article, enabled: !editing, onContents: openContents });

  if (doc.isError) {
    return (
      <div className="mx-auto grid w-full max-w-3xl gap-4">
        <BackLink onBack={onBack} />
        <Alert variant="destructive">
          <AlertDescription>{describeError(doc.error)}</AlertDescription>
        </Alert>
      </div>
    );
  }
  if (!doc.data) return <PageLoader skeleton="lines" count={3} />;
  const d = doc.data;
  const original = d.file !== null && shown === 'original' && !editing;
  return (
    <div className="relative mx-auto w-full max-w-5xl">
      <Progress key={`${d.id}:${original}`} doc={d} paused={editing} keepPlace={!original} />
      {loading && (
        <LoadBar
          fraction={fractionOf(loading)}
          label={captionOf(t, i18n.language, d.file?.kind ?? 'text', loading)}
          className="fixed inset-x-0 top-0 z-40"
        />
      )}
      {switching && <SwitchingChip label={t('shell.reader.loading.text')} />}
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <BackLink onBack={onBack} />
        <span className="ml-auto" />
        {d.file && !editing && (
          <DocModeSwitch docId={d.id} kind={d.file.kind} mode={mode} onChange={setMode} />
        )}
        {!editing && !original && (
          <ReaderFontSwitch font={headFont.font} onChange={headFont.choose} />
        )}
        {!editing && !original && (
          <ReaderSizeSwitch size={textSize.size} onChange={textSize.choose} />
        )}
        {!editing && !original && headings.length > 1 && (
          <MobileToc ref={mobileToc} headings={headings} active={active} />
        )}
        <Button size="sm" variant="outline" onClick={onSplit}>
          <Columns2 className="size-4" /> {t('shell.reader.split.open')}
        </Button>
        {d.file && (
          <Button size="sm" variant="outline" asChild>
            <a href={readerFileUrl(d.id)} download={d.file.name}>
              <Download className="size-4" /> {t('shell.reader.files.download')}
            </a>
          </Button>
        )}
        {!original && (
          <Button size="sm" variant="outline" onClick={() => setEditing((e) => !e)}>
            <Pencil className="size-4" />{' '}
            {editing ? t('shell.reader.stopEditing') : t('shell.reader.edit')}
          </Button>
        )}
      </div>
      {original ? (
        <div className={cn('transition-opacity duration-200', switching && 'opacity-45')}>
          <OriginalDoc doc={d} />
        </div>
      ) : editing ? (
        <EditDoc doc={d} onDone={() => setEditing(false)} />
      ) : (
        <div
          aria-busy={switching || undefined}
          className={cn(
            'grid gap-12 transition-opacity duration-200 lg:grid-cols-[minmax(0,1fr)_14rem]',
            switching && 'opacity-45',
          )}
        >
          <article
            ref={setArticle}
            className="min-w-0 pb-24"
            data-font={headFont.font}
            style={{ '--reader-size': textSize.value } as CSSProperties}
          >
            <p className="mb-5 flex items-center gap-3 font-mono text-micro tracking-[0.06em] text-muted-foreground uppercase">
              <span aria-hidden className="h-px w-8 bg-border" />
              {t('shell.reader.minutes', { count: minutesOf(d.size) })} ·{' '}
              <TimeAgo at={d.updatedAt} />
            </p>
            {!/^\s{0,3}#\s/m.test(d.body.slice(0, 400)) && (
              <h1
                className={cn(
                  'mb-8 max-w-[66ch] text-balance',
                  headFont.font === 'classic'
                    ? 'text-3xl leading-tight font-semibold tracking-tight sm:text-4xl'
                    : 'font-accent text-[2.6rem] leading-[1.05] tracking-[-0.01em] sm:text-5xl',
                )}
              >
                {d.title}
              </h1>
            )}
            <ReaderBody body={d.body} format={d.format} onHeadings={onHeadings} />
            {update.isError && (
              <p role="alert" className="mt-4 text-sm text-destructive">
                {t('shell.reader.actions.taskSaveFailed', { message: describeError(update.error) })}
              </p>
            )}
            <p className="mt-10 hidden text-center font-mono text-micro tracking-[0.06em] text-muted-foreground/70 [@media(hover:hover)]:block">
              {t('shell.reader.actions.keysHint')}
            </p>
            <ReaderActions root={article} docId={d.id} onToggleTask={toggleTask} />
            <SelectionBar root={article} docId={d.id} title={d.title} />
          </article>
          {headings.length > 1 && (
            <nav ref={toc} aria-label={t('shell.reader.contents')} className="hidden lg:block">
              <div className="sticky top-8 grid max-h-[calc(100vh-4rem)] gap-0.5 overflow-y-auto border-l border-hairline bg-background text-sm">
                <p className="mb-2 pl-3 font-mono text-micro tracking-[0.06em] text-muted-foreground uppercase">
                  {t('shell.reader.contents')}
                </p>
                <TocLinks headings={headings} active={active} />
              </div>
            </nav>
          )}
        </div>
      )}
    </div>
  );
}

/** A document's original file in its own layout, full width under the toolbar. */
function OriginalDoc({ doc }: { doc: ReaderDoc }) {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  return (
    <div ref={setRoot} className="grid gap-4">
      <p className="flex items-center gap-3 font-mono text-micro tracking-[0.06em] text-muted-foreground uppercase">
        <span aria-hidden className="h-px w-8 bg-border" />
        {doc.file?.name} · <TimeAgo at={doc.updatedAt} />
      </p>
      <OriginalView doc={doc} />
      {doc.file?.kind !== 'xlsx' && <SelectionBar root={root} docId={doc.id} title={doc.title} />}
    </div>
  );
}

function BackLink({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  return (
    <Button size="sm" variant="ghost" onClick={onBack}>
      <ArrowLeft className="size-4" /> {t('shell.reader.library')}
    </Button>
  );
}

function TocLinks({
  headings,
  active,
  onPick,
}: {
  headings: Heading[];
  active: string | null;
  onPick?: () => void;
}) {
  const top = Math.min(...headings.map((h) => h.level));
  return (
    <>
      {headings.map((h) => (
        <a
          key={h.id}
          href={`#${h.id}`}
          onClick={(e) => {
            e.preventDefault();
            document.getElementById(h.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            onPick?.();
          }}
          aria-current={h.id === active ? 'location' : undefined}
          className={cn(
            '-ml-px block truncate border-l-2 border-transparent py-1 pr-2 pl-3 text-muted-foreground transition-colors hover:text-foreground',
            h.level - top === 1 && 'pl-6',
            h.level - top >= 2 && 'pl-9 text-xs',
            h.id === active && 'border-foreground font-medium text-foreground',
          )}
        >
          {h.text}
        </a>
      ))}
    </>
  );
}

/** Phones and narrow windows: the contents as a dropdown. */
function MobileToc({
  ref,
  headings,
  active,
}: {
  ref: RefObject<HTMLDetailsElement | null>;
  headings: Heading[];
  active: string | null;
}) {
  const { t } = useTranslation();
  return (
    <details ref={ref} className="relative lg:hidden">
      <summary className="flex h-8 cursor-pointer list-none items-center gap-1 rounded-control border px-3 text-sm">
        <List className="size-4" /> {t('shell.reader.contents')}
      </summary>
      <div className="absolute right-0 z-20 mt-1 grid max-h-[60vh] w-72 max-w-[calc(100vw-2rem)] gap-1 overflow-y-auto rounded-surface border bg-card p-2 text-sm shadow-float">
        <TocLinks
          headings={headings}
          active={active}
          onPick={() => {
            if (ref.current) ref.current.open = false;
          }}
        />
      </div>
    </details>
  );
}

/** A thin bar at the top of the window; restores the last place on open and saves it while reading. */
function Progress({
  doc,
  paused,
  keepPlace = true,
}: {
  doc: ReaderDoc;
  paused: boolean;
  /** Off for an original's layout: its place differs from the text's, so neither restores nor saves. */
  keepPlace?: boolean;
}) {
  const [p, setP] = useState(0);
  useEffect(() => {
    if (paused) return;
    // After the body (and its code) has laid out.
    const restore = window.setTimeout(() => {
      // A link to a section (`#slug`, copied from a heading) wins over the saved place.
      const target =
        location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (target) target.scrollIntoView({ block: 'start' });
      else if (keepPlace && doc.lastPos > 0.02) {
        const max = document.documentElement.scrollHeight - window.innerHeight;
        window.scrollTo({ top: doc.lastPos * max });
      }
    }, 150);
    let save: number | undefined;
    let last = doc.lastPos;
    const onScroll = () => {
      const now = scrolled();
      setP(now);
      if (!keepPlace) return;
      window.clearTimeout(save);
      save = window.setTimeout(() => {
        if (Math.abs(now - last) < 0.01) return;
        last = now;
        void saveReaderPos(doc.id, Math.round(now * 1000) / 1000);
      }, 1000);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.clearTimeout(restore);
      window.clearTimeout(save);
      window.removeEventListener('scroll', onScroll);
    };
    // Restore once per document; `lastPos` changing from our own saves must not jump the page.
  }, [doc.id, paused, keepPlace]);
  return (
    <div
      aria-hidden
      className="fixed inset-x-0 top-0 z-30 h-0.5 origin-left bg-primary transition-transform duration-150"
      style={{ transform: `scaleX(${p})` }}
    />
  );
}

function EditDoc({ doc, onDone }: { doc: ReaderDoc; onDone: () => void }) {
  const { t } = useTranslation();
  const update = useUpdateReaderDoc(doc.id);
  const [title, setTitle] = useState(doc.title);
  const [body, setBody] = useState(doc.body);
  const dirty = title !== doc.title || body !== doc.body;
  return (
    <div className="mx-auto grid max-w-3xl gap-3">
      <Input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        aria-label={t('shell.reader.titleLabel')}
      />
      <Textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        aria-label={t('shell.reader.text')}
        className="min-h-[60vh] font-mono text-sm"
      />
      <div className="flex items-center gap-2">
        {update.isError && (
          <p className="text-sm text-destructive">{describeError(update.error)}</p>
        )}
        <span className="ml-auto" />
        <Button variant="ghost" onClick={onDone}>
          {t('shell.reader.cancel')}
        </Button>
        <Button
          disabled={!dirty || !title.trim() || update.isPending}
          onClick={() =>
            update.mutate({ title: title.trim(), body }, { onSuccess: () => onDone() })
          }
        >
          {t('shell.reader.save')}
        </Button>
      </div>
    </div>
  );
}
