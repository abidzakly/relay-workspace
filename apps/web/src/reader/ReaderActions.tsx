import { Check, Copy, Hash, SquareArrowOutUpRight, Terminal } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useStateSnapshot } from '@/lib/stateApi';
import { cn } from '@/lib/utils';
import {
  curlFor,
  editorUrl,
  endpointIn,
  filePathIn,
  sortTable,
  tableAsMarkdown,
  tableAsTsv,
  type Endpoint,
  type FilePath,
} from './enhance';
import { buildIndex, entityOf, markEntities, type Entity, type EntityIndex } from './entities';
import { ImageZoom, type ZoomFrom } from './ImageZoom';
import { PeekCard } from './PeekCard';
import { toastCopied } from '@/components/toast';

/** What the pointer (or focus) is resting on, and what it offers. */
export type ReaderTarget =
  | { kind: 'code-block'; el: HTMLElement; lang: string | null }
  | { kind: 'heading'; el: HTMLElement; endpoint: Endpoint | null }
  | { kind: 'inline'; el: HTMLElement; endpoint: Endpoint | null; path: FilePath | null }
  | { kind: 'table'; el: HTMLTableElement }
  | { kind: 'entity'; el: HTMLElement; entity: Entity };

const PICK = 'pre, .shiki, h1[id], h2[id], h3[id], table, code';
const SHOW_DELAY = 150;
const SWITCH_DELAY = 60;
const HIDE_DELAY = 220;

/** The nearest element under `node` that has something to offer, or null. Plain inline code falls through to its parent. */
function pick(
  node: Element,
  root: HTMLElement,
  index: EntityIndex | null,
  scope: string | undefined,
): ReaderTarget | null {
  if (scope && !node.closest(scope)) return null;
  const mention = node.closest<HTMLElement>('[data-ra-entity]');
  if (mention && index && root.contains(mention)) {
    const entity = entityOf(mention, index);
    if (entity) return { kind: 'entity', el: mention, entity };
  }
  let el: Element | null = node.closest(PICK);
  while (el && root.contains(el)) {
    if (el.matches('pre, .shiki')) {
      const html = el as HTMLElement;
      const lang =
        html.dataset.lang ??
        [...(html.querySelector('code')?.classList ?? [])]
          .find((c) => c.startsWith('language-'))
          ?.slice(9) ??
        null;
      return { kind: 'code-block', el: html, lang };
    }
    if (el.tagName === 'CODE') {
      if (el.closest('pre, .shiki')) {
        el = el.closest('pre, .shiki');
        continue;
      }
      const text = el.textContent ?? '';
      const endpoint = endpointIn(text);
      const path = endpoint ? null : filePathIn(text);
      if (endpoint || path) return { kind: 'inline', el: el as HTMLElement, endpoint, path };
      el = el.parentElement?.closest(PICK) ?? null;
      continue;
    }
    if (el.tagName === 'TABLE') return { kind: 'table', el: el as HTMLTableElement };
    return { kind: 'heading', el: el as HTMLElement, endpoint: endpointIn(el.textContent ?? '') };
  }
  return null;
}

function copy(text: string) {
  return navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('no clipboard'));
}

/**
 * Places the chip against its target, never over the text being read: inside the top-right corner of a code block,
 * after the last line of a heading, above a table's right edge or above inline code. Clamped to the window.
 */
function place(chip: HTMLElement, t: ReaderTarget) {
  const r = t.el.getBoundingClientRect();
  const w = chip.offsetWidth;
  const h = chip.offsetHeight;
  let top: number;
  let left: number;
  if (t.kind === 'code-block') {
    top = r.top + 6;
    left = r.right - w - 6;
  } else if (t.kind === 'heading') {
    const range = document.createRange();
    range.selectNodeContents(t.el);
    const rects = range.getClientRects();
    const last = rects[rects.length - 1] ?? r;
    top = last.top + last.height / 2 - h / 2;
    left = last.right + 10;
    // No room after the text: sit just under the heading instead.
    if (left + w > r.right + 24) {
      top = r.bottom + 4;
      left = r.left;
    }
  } else if (t.kind === 'entity') {
    top = r.bottom + 6 + h > window.innerHeight - 8 ? r.top - h - 6 : r.bottom + 6;
    left = r.left;
  } else if (t.kind === 'table') {
    // A Reader table is a block as wide as the column; its rows are as wide as the content. Beside the header row
    // when there is room, else above the table's right edge.
    const head = t.el.rows[0]?.getBoundingClientRect() ?? r;
    if (head.right + 10 + w <= r.right) {
      top = head.top + head.height / 2 - h / 2;
      left = head.right + 10;
    } else {
      top = r.top - h - 6;
      left = r.right - w;
    }
  } else {
    top = r.top - h - 6;
    left = r.left + r.width / 2 - w / 2;
  }
  if (top < 8) top = t.kind === 'code-block' ? 8 : r.bottom + 6;
  left = Math.min(Math.max(8, left), window.innerWidth - w - 8);
  const hidden = r.bottom < 0 || r.top > window.innerHeight;
  chip.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  chip.style.visibility = hidden ? 'hidden' : 'visible';
}

/**
 * The Reader's quiet actions. At rest the page is unchanged; resting the pointer (or focus) on a code block, a heading,
 * a table, an endpoint or a file path brings up one small chip of actions next to it. Inline code copies on click,
 * table headers sort, images enlarge and task boxes save back to the document. One delegated listener for the lot.
 */
export function ReaderActions({
  root,
  docId,
  onToggleTask,
  scope,
  zoomImages = true,
  extra,
}: {
  root: HTMLElement | null;
  /** The document, for a heading's link. Without it, a heading offers only its endpoint. */
  docId?: string;
  onToggleTask?: (index: number, checked: boolean) => void;
  /** Only elements inside this selector take part (the Cockpit: its markdown, not its cards and buttons). */
  scope?: string;
  /** A click on an image opens it large. Off where the page has its own image viewer. */
  zoomImages?: boolean;
  /** More actions for a target, after the built-in ones (the Cockpit's Expand, Wrap, Quote, Tree). */
  extra?: (target: ReaderTarget, close: () => void) => ReactNode;
}) {
  const { t } = useTranslation();
  const [target, setTarget] = useState<ReaderTarget | null>(null);
  const [zoom, setZoom] = useState<ZoomFrom | null>(null);
  const [said, setSaid] = useState('');
  const chip = useRef<HTMLDivElement>(null);
  const snapshot = useStateSnapshot().data;
  const index = useMemo(() => (snapshot ? buildIndex(snapshot) : null), [snapshot]);
  const indexRef = useRef(index);
  indexRef.current = index;
  const current = useRef<ReaderTarget | null>(null);
  const timer = useRef<number | undefined>(undefined);
  current.current = target;

  const announce = useCallback(
    (text: string) => {
      setSaid('');
      window.requestAnimationFrame(() => setSaid(text || t('shell.reader.actions.copied')));
    },
    [t],
  );

  // Hover intent: show after a short rest, switch faster once a chip is up, hide after a grace period so the pointer
  // can travel onto the chip.
  useEffect(() => {
    if (!root) return;
    const schedule = (next: ReaderTarget | null) => {
      window.clearTimeout(timer.current);
      const delay = next ? (current.current ? SWITCH_DELAY : SHOW_DELAY) : HIDE_DELAY;
      timer.current = window.setTimeout(() => setTarget(next), delay);
    };
    const consider = (node: EventTarget | null) => {
      if (!(node instanceof Element)) return;
      if (chip.current?.contains(node)) {
        window.clearTimeout(timer.current);
        return;
      }
      const next = root.contains(node) ? pick(node, root, indexRef.current, scope) : null;
      if (next?.el === current.current?.el) {
        window.clearTimeout(timer.current);
        return;
      }
      schedule(next);
    };
    const onOver = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      // While text is selected, the selection bar (reader/SelectionBar.tsx) is the one thing showing.
      if (!(window.getSelection()?.isCollapsed ?? true)) return schedule(null);
      consider(e.target);
    };
    const onFocus = (e: FocusEvent) => consider(e.target);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && current.current) setTarget(null);
    };
    document.addEventListener('pointerover', onOver);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(timer.current);
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('keydown', onKey);
    };
  }, [root, scope]);

  // Code blocks, tables and their headers take focus, so a keyboard reader reaches the chip and the sort too.
  useEffect(() => {
    if (!root) return;
    // Also marks the cards and MRs the text mentions. Both passes are idempotent: the observer sees their own
    // changes, finds nothing new to do, and settles.
    const mark = () => {
      const areas = scope ? [...root.querySelectorAll<HTMLElement>(scope)] : [root];
      for (const area of areas) {
        area
          .querySelectorAll<HTMLElement>('pre, .shiki, table, th')
          .forEach((el) => el.hasAttribute('tabindex') || el.setAttribute('tabindex', '0'));
        if (index) markEntities(area, index);
      }
    };
    mark();
    const mo = new MutationObserver(mark);
    mo.observe(root, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [root, index, scope]);

  // Clicks: inline code copies, table headers sort, images enlarge. Task boxes save.
  useEffect(() => {
    if (!root) return;
    const onClick = (e: MouseEvent) => {
      const node = e.target as Element;
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      if (scope && !node.closest(scope)) return;
      const img = zoomImages ? node.closest<HTMLImageElement>('img') : null;
      if (img && root.contains(img)) {
        e.preventDefault();
        setTarget(null);
        setZoom({
          src: img.currentSrc || img.src,
          alt: img.alt,
          rect: img.getBoundingClientRect(),
        });
        return;
      }
      const th = node.closest<HTMLTableCellElement>('th');
      if (th && root.contains(th) && !node.closest('a, button, input')) {
        sortTable(th);
        return;
      }
      const code = node.closest<HTMLElement>('code');
      if (!code || !root.contains(code) || code.closest('pre, .shiki, a')) return;
      if (!(window.getSelection()?.isCollapsed ?? true)) return;
      void copy(code.textContent ?? '').then(() => {
        code.classList.remove('ra-copied');
        void code.offsetWidth;
        code.classList.add('ra-copied');
        window.setTimeout(() => code.classList.remove('ra-copied'), 1200);
        announce('');
      });
    };
    const onChange = (e: Event) => {
      const box = e.target;
      if (!(box instanceof HTMLInputElement) || box.dataset.task === undefined) return;
      onToggleTask?.(Number(box.dataset.task), box.checked);
    };
    const onSortKey = (e: KeyboardEvent) => {
      const th = (e.target as Element).closest?.('th');
      if (
        th &&
        root.contains(th) &&
        (!scope || th.closest(scope)) &&
        (e.key === 'Enter' || e.key === ' ')
      ) {
        e.preventDefault();
        sortTable(th);
      }
    };
    root.addEventListener('click', onClick);
    root.addEventListener('change', onChange);
    root.addEventListener('keydown', onSortKey);
    return () => {
      root.removeEventListener('click', onClick);
      root.removeEventListener('change', onChange);
      root.removeEventListener('keydown', onSortKey);
    };
  }, [root, onToggleTask, announce, scope, zoomImages]);

  // Keep the chip glued to its target while the page scrolls or resizes.
  useLayoutEffect(() => {
    const el = chip.current;
    if (!el || !target) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!target.el.isConnected) setTarget(null);
        else place(el, target);
      });
    };
    place(el, target);
    window.addEventListener('scroll', update, { passive: true, capture: true });
    window.addEventListener('resize', update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', update, { capture: true });
      window.removeEventListener('resize', update);
    };
  }, [target]);

  const sectionLink = (doc: string, id: string) =>
    `${location.origin}${location.pathname}?doc=${encodeURIComponent(doc)}#${encodeURIComponent(id)}`;

  let actions: ReactNode = null;
  if (target?.kind === 'code-block') {
    actions = (
      <>
        {target.lang && (
          <span className="px-1.5 font-mono text-micro tracking-[0.06em] text-muted-foreground uppercase">
            {target.lang}
          </span>
        )}
        <ChipButton
          icon={Copy}
          label={t('shell.reader.actions.copyCode')}
          text={() => target.el.querySelector('code')?.textContent ?? target.el.textContent ?? ''}
          onDone={announce}
        />
      </>
    );
  } else if (target?.kind === 'heading') {
    actions =
      docId || target.endpoint ? (
        <>
          {docId && (
            <ChipButton
              icon={Hash}
              label={t('shell.reader.actions.copyLink')}
              text={() => sectionLink(docId, target.el.id)}
              onDone={announce}
              iconOnly
            />
          )}
          {target.endpoint && <EndpointButtons endpoint={target.endpoint} onDone={announce} />}
        </>
      ) : null;
  } else if (target?.kind === 'inline') {
    actions = target.endpoint ? (
      <EndpointButtons endpoint={target.endpoint} onDone={announce} />
    ) : target.path ? (
      <>
        <ChipButton
          icon={Copy}
          label={t('shell.reader.actions.copyPath')}
          text={() => target.path!.path}
          onDone={announce}
        />
        {target.path.absolute && (
          <a href={editorUrl(target.path)} className={CHIP_BUTTON} onClick={() => setTarget(null)}>
            <SquareArrowOutUpRight aria-hidden className="size-3.5" />
            {t('shell.reader.actions.openInEditor')}
          </a>
        )}
      </>
    ) : null;
  } else if (target?.kind === 'entity' && index) {
    actions = <PeekCard entity={target.entity} index={index} />;
  } else if (target?.kind === 'table') {
    actions = (
      <>
        <ChipButton
          icon={Copy}
          label={t('shell.reader.actions.copyMarkdown')}
          text={() => tableAsMarkdown(target.el)}
          onDone={announce}
        />
        <ChipButton
          icon={Copy}
          label={t('shell.reader.actions.copyTsv')}
          text={() => tableAsTsv(target.el)}
          onDone={announce}
        />
      </>
    );
  }
  const more =
    target && extra && target.kind !== 'entity' ? extra(target, () => setTarget(null)) : null;
  if (more)
    actions = (
      <>
        {actions}
        {more}
      </>
    );

  return (
    <>
      {target &&
        actions &&
        createPortal(
          <div
            ref={chip}
            role="toolbar"
            className={cn(
              'ra-chip fixed top-0 left-0 z-[60] border border-hairline bg-popover/95 text-xs shadow-float backdrop-blur-md',
              target.kind === 'entity'
                ? 'grid w-80 max-w-[calc(100vw-1rem)] gap-2 rounded-surface p-3'
                : 'flex items-center gap-0.5 rounded-full p-0.5',
            )}
            style={{ visibility: 'hidden' }}
          >
            {actions}
          </div>,
          document.body,
        )}
      <span aria-live="polite" className="sr-only">
        {said}
      </span>
      {zoom && <ImageZoom from={zoom} onClose={() => setZoom(null)} />}
    </>
  );
}

export const CHIP_BUTTON =
  'inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-foreground/80 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring';

function ChipButton({
  icon: Icon,
  label,
  text,
  onDone,
  iconOnly,
}: {
  icon: typeof Copy;
  label: string;
  text: () => string;
  onDone: (said: string) => void;
  iconOnly?: boolean;
}) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const id = window.setTimeout(() => setDone(false), 1200);
    return () => window.clearTimeout(id);
  }, [done]);
  const Shown = done ? Check : Icon;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(CHIP_BUTTON, iconOnly && 'w-7 justify-center px-0')}
      onClick={() =>
        void copy(text()).then(() => {
          setDone(true);
          toastCopied();
          onDone('');
        })
      }
    >
      <Shown aria-hidden className={cn('size-3.5', done && 'text-moss')} />
      {!iconOnly && <span>{label}</span>}
    </button>
  );
}

function EndpointButtons({
  endpoint,
  onDone,
}: {
  endpoint: Endpoint;
  onDone: (said: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <ChipButton
        icon={Copy}
        label={t('shell.reader.actions.copyPath')}
        text={() => endpoint.path}
        onDone={onDone}
      />
      <ChipButton
        icon={Terminal}
        label={t('shell.reader.actions.copyCurl')}
        text={() => curlFor(endpoint)}
        onDone={onDone}
      />
    </>
  );
}
