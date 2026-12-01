import { ArrowLeft, BookOpen, FileUp, List, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { useSearchParams } from 'react-router';
import { readerTitleOf, READER_BODY_MAX, type ReaderDoc, type ReaderFormat } from '@relay/shared';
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
  saveReaderPos,
  useCreateReaderDoc,
  useDeleteReaderDoc,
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
import { PageLoader } from '@/components/loading';

const NO_HEADINGS: Heading[] = [];

/** About 230 words a minute, 6 characters a word. */
const minutesOf = (chars: number) => Math.max(1, Math.round(chars / 6 / 230));

const formatOf = (name: string): ReaderFormat =>
  /\.(md|markdown|mdx)$/i.test(name) ? 'md' : 'txt';

/**
 * Reader: a library of Markdown / text documents kept on the server, read in one calm column with a table of contents,
 * highlighted code (Wake and Dream) and the place you left off. `?doc=<id>` opens one.
 */
export function Reader() {
  const [params, setParams] = useSearchParams();
  const id = params.get('doc');
  const open = (next: string | null) => setParams(next ? { doc: next } : {});
  return id ? <ReadView id={id} onBack={() => open(null)} /> : <Library onOpen={open} />;
}

function Library({ onOpen }: { onOpen: (id: string) => void }) {
  const list = useReaderList();
  const remove = useDeleteReaderDoc();
  const [composing, setComposing] = useState(false);
  const { t } = useTranslation();
  const { confirm, confirmDialog } = useConfirm();
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6">
      <PageTitle
        accent={
          <Button size="sm" onClick={() => setComposing((c) => !c)}>
            <Plus className="size-4" /> New
          </Button>
        }
      >
        Reader
      </PageTitle>
      {composing && (
        <NewDoc
          onCreated={(id) => {
            setComposing(false);
            onOpen(id);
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
          <p>Nothing to read yet. Paste some Markdown or open a .md / .txt file.</p>
          <Button variant="outline" onClick={() => setComposing(true)}>
            <Plus className="size-4" /> New document
          </Button>
        </div>
      )}
      <ul className="grid gap-2">
        {list.data?.map((d) => (
          <li
            key={d.id}
            className="group relative flex items-center gap-3 overflow-hidden rounded-surface border border-hairline bg-card px-5 py-4 transition-colors hover:border-border"
          >
            <button
              type="button"
              onClick={() => onOpen(d.id)}
              className="grid min-w-0 flex-1 gap-1.5 text-left focus-visible:outline-none"
            >
              <span className="truncate font-accent text-2xl leading-tight tracking-[-0.01em]">
                {d.title}
              </span>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-micro text-muted-foreground uppercase">
                <Badge variant="outline">{d.format === 'md' ? 'Markdown' : 'Text'}</Badge>
                <span>{minutesOf(d.size)} min read</span>
                {d.lastPos > 0.02 && <span>{Math.round(d.lastPos * 100)}% read</span>}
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
            <Button
              size="icon"
              variant="ghost"
              aria-label={`Delete ${d.title}`}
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
          </li>
        ))}
      </ul>
      {confirmDialog}
    </div>
  );
}

/** What the new-doc form opens: Markdown or plain text. */
const READER_ACCEPT = ['.md', '.markdown', '.mdx', '.txt', 'text/markdown', 'text/plain'] as const;

function NewDoc({
  onCreated,
  onCancel,
}: {
  onCreated: (id: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const create = useCreateReaderDoc();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [format, setFormat] = useState<ReaderFormat>('md');
  const [fileError, setFileError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const load = (f: File) => {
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
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) load(f);
  };
  const dz = useDropzone(
    {
      accept: [...READER_ACCEPT],
      maxFiles: 1,
      acceptLabel: t('shell.upload.textLabel'),
    },
    (files) => load(files[0]!),
    setFileError,
  );

  const save = () =>
    create.mutate(
      { title: title.trim() || readerTitleOf(body), format, body },
      { onSuccess: (d) => onCreated(d.id) },
    );

  return (
    <div className="relative grid gap-3 rounded-surface border bg-card p-4" {...dz.bind}>
      <DropOverlay
        drag={dz.drag}
        title={t('shell.dropzone.openFile')}
        hint={t('shell.upload.textHint')}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Title (optional: taken from the first heading)"
          className="min-w-0 flex-1"
        />
        <input
          ref={file}
          type="file"
          accept={READER_ACCEPT.join(',')}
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
        placeholder="Paste Markdown or plain text…"
        className="min-h-48 font-mono text-sm"
      />
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1" role="radiogroup" aria-label="Format">
          {(['md', 'txt'] as const).map((f) => (
            <Button
              key={f}
              size="sm"
              variant={format === f ? 'default' : 'outline'}
              role="radio"
              aria-checked={format === f}
              onClick={() => setFormat(f)}
            >
              {f === 'md' ? 'Markdown' : 'Plain text'}
            </Button>
          ))}
        </div>
        <span className="ml-auto" />
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button disabled={!body.trim() || create.isPending} onClick={save}>
          Save and read
        </Button>
      </div>
      {(fileError || create.isError) && (
        <p className="text-sm text-destructive">{fileError ?? describeError(create.error)}</p>
      )}
    </div>
  );
}

/** 0–1 of the page scrolled. */
const scrolled = () => {
  const max = document.documentElement.scrollHeight - window.innerHeight;
  return max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
};

function ReadView({ id, onBack }: { id: string; onBack: () => void }) {
  const doc = useReaderDoc(id);
  const [editing, setEditing] = useState(false);
  const [headings, setHeadings] = useState<Heading[]>([]);
  const onHeadings = useCallback((h: Heading[]) => setHeadings(h), []);
  const active = useActiveHeading(editing ? NO_HEADINGS : headings);
  const textSize = useReaderSize();
  const headFont = useReaderFont();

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
  return (
    <div className="mx-auto w-full max-w-5xl">
      <Progress key={d.id} doc={d} paused={editing} />
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <BackLink onBack={onBack} />
        <span className="ml-auto" />
        {!editing && <ReaderFontSwitch font={headFont.font} onChange={headFont.choose} />}
        {!editing && <ReaderSizeSwitch size={textSize.size} onChange={textSize.choose} />}
        {!editing && headings.length > 1 && <MobileToc headings={headings} active={active} />}
        <Button size="sm" variant="outline" onClick={() => setEditing((e) => !e)}>
          <Pencil className="size-4" /> {editing ? 'Stop editing' : 'Edit'}
        </Button>
      </div>
      {editing ? (
        <EditDoc doc={d} onDone={() => setEditing(false)} />
      ) : (
        <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_14rem]">
          <article
            className="min-w-0 pb-24"
            data-font={headFont.font}
            style={{ '--reader-size': textSize.value } as CSSProperties}
          >
            <p className="mb-5 flex items-center gap-3 font-mono text-micro tracking-[0.06em] text-muted-foreground uppercase">
              <span aria-hidden className="h-px w-8 bg-border" />
              {minutesOf(d.size)} min read · <TimeAgo at={d.updatedAt} />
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
          </article>
          {headings.length > 1 && (
            <nav aria-label="Contents" className="hidden lg:block">
              <div className="sticky top-8 grid max-h-[80vh] gap-0.5 overflow-y-auto border-l border-hairline text-sm">
                <p className="mb-2 pl-3 font-mono text-micro tracking-[0.06em] text-muted-foreground uppercase">
                  Contents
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

function BackLink({ onBack }: { onBack: () => void }) {
  return (
    <Button size="sm" variant="ghost" onClick={onBack}>
      <ArrowLeft className="size-4" /> Library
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
function MobileToc({ headings, active }: { headings: Heading[]; active: string | null }) {
  const ref = useRef<HTMLDetailsElement>(null);
  return (
    <details ref={ref} className="relative lg:hidden">
      <summary className="flex h-8 cursor-pointer list-none items-center gap-1 rounded-control border px-3 text-sm">
        <List className="size-4" /> Contents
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
function Progress({ doc, paused }: { doc: ReaderDoc; paused: boolean }) {
  const [p, setP] = useState(0);
  useEffect(() => {
    if (paused) return;
    // After the body (and its code) has laid out.
    const restore = window.setTimeout(() => {
      if (doc.lastPos > 0.02) {
        const max = document.documentElement.scrollHeight - window.innerHeight;
        window.scrollTo({ top: doc.lastPos * max });
      }
    }, 150);
    let save: number | undefined;
    let last = doc.lastPos;
    const onScroll = () => {
      const now = scrolled();
      setP(now);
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
  }, [doc.id, paused]);
  return (
    <div
      aria-hidden
      className="fixed inset-x-0 top-0 z-30 h-0.5 origin-left bg-primary transition-transform duration-150"
      style={{ transform: `scaleX(${p})` }}
    />
  );
}

function EditDoc({ doc, onDone }: { doc: ReaderDoc; onDone: () => void }) {
  const update = useUpdateReaderDoc(doc.id);
  const [title, setTitle] = useState(doc.title);
  const [body, setBody] = useState(doc.body);
  const dirty = title !== doc.title || body !== doc.body;
  return (
    <div className="mx-auto grid max-w-3xl gap-3">
      <Input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Title" />
      <Textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        aria-label="Text"
        className="min-h-[60vh] font-mono text-sm"
      />
      <div className="flex items-center gap-2">
        {update.isError && (
          <p className="text-sm text-destructive">{describeError(update.error)}</p>
        )}
        <span className="ml-auto" />
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button
          disabled={!dirty || !title.trim() || update.isPending}
          onClick={() =>
            update.mutate({ title: title.trim(), body }, { onSuccess: () => onDone() })
          }
        >
          Save
        </Button>
      </div>
    </div>
  );
}
