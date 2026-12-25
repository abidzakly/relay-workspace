import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Columns2,
  ExternalLink,
  FileCode2,
  Square,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { declLine, declRegex, type SymbolCandidate } from '@relay/shared';
import { DiffSlice } from '@/components/mr/history/DiffSlice';
import { LoadingBlock, SkeletonCode, Spinner } from '@/components/loading';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { describeError } from '@/lib/api';
import { resolveSymbolAt, useViewerFile } from '@/lib/reviewApi';
import { useSplitRatio, useWide } from '@/lib/useSplitRatio';
import { cn } from '@/lib/utils';
import { diffFileFromTexts } from '../textDiff';
import '../review.css';
import { SymbolLinks } from './links';
import { ViewerSourceContext } from './source';
import {
  currentEntry,
  entryOf,
  useCodeViewer,
  type OpenHow,
  type ViewerEntry,
  type ViewerSource,
  type ViewerTab,
} from './store';

/** Context large enough that the whole file is one hunk: every line drawn, the diff's changes marked in place. */
const WHOLE_FILE = Number.MAX_SAFE_INTEGER;
/** Classes put on the line the viewer opened at. */
const TARGET = ['ring-2', 'ring-inset', 'ring-primary'];
const SPLIT_KEY = 'relay.codeViewer.split';

const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);

/** Mounted once in the app layout; any page opens it with `openCodeViewer`. */
export function CodeViewerHost() {
  const open = useCodeViewer((s) => s.open);
  const source = useCodeViewer((s) => s.source);
  const close = useCodeViewer((s) => s.close);
  if (!source) return null;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      {open && <Viewer source={source} />}
    </Dialog>
  );
}

function Viewer({ source }: { source: ViewerSource }) {
  const { t } = useTranslation();
  const wide = useWide();
  const panes = useCodeViewer((s) => s.panes);
  const focus = useCodeViewer((s) => s.focus);
  const cockpitWorkspace = useCodeViewer((s) => s.cockpitWorkspace);
  const { back, forward, toggleSplit, moveTab, setFocus, close } = useCodeViewer.getState();
  const split = useSplitRatio(SPLIT_KEY);
  /** Each pane's scroll box, so Back / Forward / a click can keep where the reader was. */
  const bodies = useRef<(HTMLDivElement | null)[]>([null, null]);
  const scrollOf = (pane: number) => bodies.current[pane]?.scrollTop ?? null;

  const focused = panes[focus] ?? panes[0]!;
  const tab = focused.tabs.find((x) => x.id === focused.active) ?? null;
  const entry = tab ? currentEntry(tab) : null;
  const two = panes.length === 2;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!e.altKey || e.metaKey || e.ctrlKey) return;
    if (e.key === 'ArrowLeft') back(focus, scrollOf(focus));
    else if (e.key === 'ArrowRight') forward(focus, scrollOf(focus));
    else return;
    e.preventDefault();
  };
  // The mouse's own back / forward buttons, as in a browser.
  const onMouseUp = (e: MouseEvent<HTMLDivElement>) => {
    if (e.button === 3) back(focus, scrollOf(focus));
    else if (e.button === 4) forward(focus, scrollOf(focus));
    else return;
    e.preventDefault();
  };

  const note =
    source.kind === 'mr'
      ? t('viewer.noteMr')
      : t('viewer.noteCompare', { from: source.from, to: source.to });

  return (
    <DialogContent
      variant="full"
      onKeyDown={onKeyDown}
      onMouseUp={onMouseUp}
      aria-describedby="code-viewer-note"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 border-b border-hairline py-2 pr-12 pl-3">
        <DialogTitle className="sr-only">{t('viewer.title')}</DialogTitle>
        <Button
          size="sm"
          variant="ghost"
          disabled={!tab || tab.index === 0}
          onClick={() => back(focus, scrollOf(focus))}
          aria-label={t('viewer.back')}
          title={t('viewer.backHint')}
        >
          <ArrowLeft className="size-4" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={!tab || tab.index >= tab.history.length - 1}
          onClick={() => forward(focus, scrollOf(focus))}
          aria-label={t('viewer.forward')}
          title={t('viewer.forwardHint')}
        >
          <ArrowRight className="size-4" />
        </Button>
        <FileCode2 className="ml-1 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-mono text-sm" title={entry?.path}>
          {entry?.path}
        </span>
        <DialogDescription
          id="code-viewer-note"
          className="hidden text-xs text-muted-foreground xl:block"
          title={t('viewer.hint')}
        >
          {note}
        </DialogDescription>
        {cockpitWorkspace && entry && (
          <Button size="sm" variant="ghost" asChild>
            <Link
              to={`/cockpit?ws=${encodeURIComponent(cockpitWorkspace)}&tab=files&file=${encodeURIComponent(entry.path)}`}
              onClick={close}
            >
              <ExternalLink className="size-4" />
              <span className="hidden sm:inline">{t('viewer.cockpit')}</span>
            </Link>
          </Button>
        )}
        {tab && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => moveTab(focus, tab.id)}
            aria-label={t('viewer.moveTab')}
            title={t('viewer.moveTab')}
          >
            <ArrowLeftRight className="size-4" />
          </Button>
        )}
        <Button
          size="sm"
          variant={two ? 'default' : 'outline'}
          onClick={toggleSplit}
          aria-pressed={two}
          aria-label={two ? t('viewer.unsplit') : t('viewer.split')}
          title={two ? t('viewer.unsplit') : t('viewer.split')}
        >
          {two ? <Square className="size-4" /> : <Columns2 className="size-4" />}
        </Button>
      </div>

      <div className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)]">
        {two && !wide ? (
          <div role="tablist" className="grid grid-cols-2 gap-1 border-b border-hairline p-1.5">
            {[0, 1].map((i) => (
              <Button
                key={i}
                role="tab"
                size="sm"
                aria-selected={focus === i}
                variant={focus === i ? 'default' : 'outline'}
                onClick={() => setFocus(i)}
              >
                {i === 0 ? t('viewer.paneLeft') : t('viewer.paneRight')}
              </Button>
            ))}
          </div>
        ) : (
          <span />
        )}
        <div
          ref={split.box}
          className={cn('grid min-h-0', split.dragging && 'select-none')}
          style={{
            gridTemplateColumns: two && wide ? split.columns : 'minmax(0, 1fr)',
          }}
        >
          {panes.map((p, i) => (
            <PaneSlot
              key={i}
              index={i}
              hidden={
                two && (wide ? (i === 0 ? split.ratio === 0 : split.ratio === 1) : focus !== i)
              }
              focused={two && focus === i}
              source={source}
              bodyRef={(el) => {
                bodies.current[i] = el;
              }}
              handle={
                i === 0 && two && wide ? (
                  <div
                    {...split.handle}
                    aria-label={t('viewer.resize')}
                    title={t('viewer.resizeHint')}
                  />
                ) : null
              }
            />
          ))}
        </div>
      </div>
    </DialogContent>
  );
}

/** A pane plus, after the left one, the resize handle (both are grid columns). */
function PaneSlot({
  handle,
  ...p
}: {
  index: number;
  hidden: boolean;
  focused: boolean;
  source: ViewerSource;
  bodyRef: (el: HTMLDivElement | null) => void;
  handle: React.ReactNode;
}) {
  return (
    <>
      <Pane {...p} />
      {handle}
    </>
  );
}

function Pane({
  index,
  hidden,
  focused,
  source,
  bodyRef,
}: {
  index: number;
  hidden: boolean;
  focused: boolean;
  source: ViewerSource;
  bodyRef: (el: HTMLDivElement | null) => void;
}) {
  const { t } = useTranslation();
  const pane = useCodeViewer((s) => s.panes[index]);
  const { activate, closeTab, setFocus } = useCodeViewer.getState();
  const body = useRef<HTMLDivElement | null>(null);
  if (!pane) return null;
  const tab = pane.tabs.find((x) => x.id === pane.active) ?? null;

  return (
    <section
      className={cn(
        'grid min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)]',
        hidden && 'hidden',
        focused && 'shadow-[inset_0_2px_0_var(--primary)]',
      )}
      onPointerDownCapture={() => setFocus(index)}
      aria-label={index === 0 ? t('viewer.paneLeft') : t('viewer.paneRight')}
    >
      <div
        role="tablist"
        aria-label={t('viewer.tabs')}
        className="flex min-w-0 overflow-x-auto border-b border-hairline bg-muted/30"
      >
        {pane.tabs.map((x) => (
          <TabButton
            key={x.id}
            tab={x}
            source={source}
            active={x.id === pane.active}
            onSelect={() => activate(index, x.id)}
            onClose={() => closeTab(index, x.id)}
          />
        ))}
      </div>
      <div
        ref={(el) => {
          body.current = el;
          bodyRef(el);
        }}
        className="min-h-0 overflow-y-auto overscroll-contain"
      >
        {tab ? (
          <FileView
            key={`${tab.id}:${tab.index}`}
            pane={index}
            tab={tab}
            source={source}
            body={body}
          />
        ) : (
          <p className="p-6 text-sm text-muted-foreground">{t('viewer.empty')}</p>
        )}
      </div>
    </section>
  );
}

function TabButton({
  tab,
  source,
  active,
  onSelect,
  onClose,
}: {
  tab: ViewerTab;
  source: ViewerSource;
  active: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const e = currentEntry(tab);
  const q = useViewerFile(source, e.path, e.oldPath);
  const changed = q.data && !q.data.tooLarge && q.data.oldText !== q.data.newText;
  const name = baseName(e.path);
  return (
    <div
      className={cn(
        'group flex shrink-0 items-center border-r border-hairline text-xs',
        active ? 'bg-popover text-foreground' : 'text-muted-foreground hover:bg-accent/60',
      )}
      onAuxClick={(ev) => {
        if (ev.button !== 1) return;
        ev.preventDefault();
        onClose();
      }}
    >
      <button
        type="button"
        role="tab"
        aria-selected={active}
        title={e.path}
        onClick={onSelect}
        className="flex max-w-56 items-center gap-1.5 py-2 pl-3 font-mono focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
      >
        <span className="truncate">{name}</span>
        {changed && (
          <span
            className="size-1.5 shrink-0 rounded-full bg-primary"
            title={t('viewer.changed')}
            aria-label={t('viewer.changed')}
          />
        )}
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label={t('viewer.closeTab', { name })}
        title={t('viewer.closeTab', { name })}
        className={cn(
          'mx-1 rounded p-0.5 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          !active && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
        )}
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}

type Notice =
  | { kind: 'busy'; name: string }
  | { kind: 'none'; name: string }
  | { kind: 'error'; name: string; error: string }
  | { kind: 'pick'; name: string; candidates: SymbolCandidate[]; how: OpenHow };

function FileView({
  pane,
  tab,
  source,
  body,
}: {
  pane: number;
  tab: ViewerTab;
  source: ViewerSource;
  body: RefObject<HTMLDivElement | null>;
}) {
  const { t } = useTranslation();
  const entry = currentEntry(tab);
  const go = useCodeViewer((s) => s.go);
  const q = useViewerFile(source, entry.path, entry.oldPath);
  const [notice, setNotice] = useState<Notice | null>(null);
  const ask = useRef(0);

  const file = useMemo(
    () =>
      q.data && !q.data.tooLarge
        ? diffFileFromTexts(entry.path, q.data.oldText, q.data.newText, { context: WHOLE_FILE })
        : null,
    [q.data, entry.path],
  );
  const files = useMemo(() => (file ? [file] : []), [file]);

  useScrollTo(body, entry, Boolean(file));

  useEffect(() => {
    if (notice?.kind !== 'none' && notice?.kind !== 'error') return;
    const id = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(id);
  }, [notice]);

  const open = useCallback(
    (c: SymbolCandidate, how: OpenHow) =>
      go(
        pane,
        entryOf(c.path, { line: c.line }),
        how,
        how === 'current' ? (body.current?.scrollTop ?? null) : null,
      ),
    [go, pane, body],
  );

  const follow = async (e: MouseEvent<HTMLDivElement>) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-sym],[data-import]');
    if (!el) return;
    if (e.type === 'click' && e.button !== 0) return;
    if (e.type === 'auxclick' && e.button !== 1) return;
    if (window.getSelection()?.toString()) return; // selecting text, not following a link
    e.preventDefault();
    const how: OpenHow =
      e.metaKey || e.ctrlKey || e.button === 1 ? 'tab' : e.altKey ? 'side' : 'current';
    const sym = el.dataset.sym;
    const imp = el.dataset.import;
    const name = sym ?? imp ?? '';
    // Declared in this very file: jump there (it is still a step Back can undo).
    if (sym) {
      const line = declLine(q.data?.newText ?? null, declRegex(sym));
      if (line !== null) return open({ path: entry.path, line }, how);
    }
    const n = ++ask.current;
    setNotice({ kind: 'busy', name });
    try {
      const r = await resolveSymbolAt(source, entry.path, sym ? { symbol: sym } : { import: imp! });
      if (n !== ask.current) return;
      if (r.candidates.length === 0) setNotice({ kind: 'none', name });
      else if (r.candidates.length === 1) {
        setNotice(null);
        open(r.candidates[0]!, how);
      } else setNotice({ kind: 'pick', name, candidates: r.candidates, how });
    } catch (err) {
      if (n === ask.current) setNotice({ kind: 'error', name, error: describeError(err) });
    }
  };

  return (
    <div className="grid min-w-0 content-start gap-2 p-3">
      {notice && (
        <div
          role="status"
          className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-hairline bg-popover px-3 py-2 text-sm shadow-float"
        >
          {notice.kind === 'busy' && (
            <>
              <Spinner className="size-4" /> {t('viewer.resolving', { name: notice.name })}
            </>
          )}
          {notice.kind === 'none' && t('viewer.notFound', { name: notice.name })}
          {notice.kind === 'error' &&
            t('viewer.resolveError', { name: notice.name, error: notice.error })}
          {notice.kind === 'pick' && (
            <>
              <span className="w-full">{t('viewer.pick', { name: notice.name })}</span>
              {notice.candidates.map((c) => (
                <Button
                  key={c.path}
                  size="sm"
                  variant="outline"
                  className="font-mono"
                  onClick={() => {
                    setNotice(null);
                    open(c, notice.how);
                  }}
                >
                  {c.path}
                  {c.line !== null && `:${c.line}`}
                </Button>
              ))}
            </>
          )}
          {notice.kind !== 'busy' && (
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto"
              onClick={() => setNotice(null)}
              aria-label={t('viewer.dismiss')}
            >
              <X className="size-4" />
            </Button>
          )}
        </div>
      )}
      {q.isPending && (
        <LoadingBlock label={t('viewer.loading')} skeleton={<SkeletonCode count={16} />} />
      )}
      {q.error && (
        <Alert variant="destructive">
          <AlertTitle>{t('viewer.error')}</AlertTitle>
          <AlertDescription>{describeError(q.error)}</AlertDescription>
        </Alert>
      )}
      {q.data?.tooLarge && <p className="text-sm text-muted-foreground">{t('viewer.tooLarge')}</p>}
      {file && (
        // Inside the viewer no file header button (it would open what is already open).
        <ViewerSourceContext.Provider value={null}>
          <SymbolLinks.Provider value>
            <div className="cv-body min-w-0" onClick={follow} onAuxClick={follow}>
              <DiffSlice files={files} anchorPrefix={`cv-${tab.id}`} reveal />
            </div>
          </SymbolLinks.Provider>
        </ViewerSourceContext.Provider>
      )}
    </div>
  );
}

/** Once the file is drawn: scroll to the entry's line (and mark it), or back to where the reader left it. */
function useScrollTo(body: RefObject<HTMLDivElement | null>, entry: ViewerEntry, ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    let row: Element | null = null;
    const raf = requestAnimationFrame(() => {
      const box = body.current;
      if (!box) return;
      if (entry.line !== null) {
        const key = `${entry.side === 'old' ? 'o' : 'n'}${entry.line}`;
        row = box.querySelector(`[data-line="${key}"]`);
        if (row) {
          row.classList.add(...TARGET);
          row.scrollIntoView({ block: 'center' });
          return;
        }
      }
      box.scrollTop = entry.scroll ?? 0;
    });
    return () => {
      cancelAnimationFrame(raf);
      row?.classList.remove(...TARGET);
    };
  }, [body, entry, ready]);
}
