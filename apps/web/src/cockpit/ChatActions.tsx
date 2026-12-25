import { Braces, Expand, MessageSquareQuote, WrapText } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { JsonTree, parseJsonTree } from '@/components/JsonTree';
import { CHIP_BUTTON, ReaderActions, type ReaderTarget } from '@/reader/ReaderActions';
import type { PendingCockpitQuote } from './CockpitQuoteBar';
import { readTable, TableOverlay, type TableData } from './TableOverlay';

/** The chat's markdown (agent replies and sent messages), not its cards, buttons and composer. */
const SCOPE = '.md.ck-prose';

/** A ` ```json ` block shown as a tree: the host after the hidden `<pre>`, and the parsed value. */
interface Tree {
  pre: HTMLElement;
  host: HTMLElement;
  value: unknown;
}

/**
 * The Cockpit chat's quiet actions: the Reader's (copy code, copy a table as Markdown or TSV, sort by a header, endpoint
 * curl, open a file path, peek an MR, card or branch) plus Expand for a table, Wrap and Quote for a code block, and a
 * Tree view for JSON. Also widens tables that need the room (see `.is-wide` in cockpit.css).
 */
export function ChatActions({
  root,
  onQuote,
}: {
  root: HTMLElement | null;
  onQuote: (q: PendingCockpitQuote) => void;
}) {
  const { t } = useTranslation();
  const [table, setTable] = useState<TableData | null>(null);
  const [trees, setTrees] = useState<Tree[]>([]);
  useWideTables(root);

  // A re-rendered message drops its old nodes: a tree whose block is gone goes too.
  useEffect(() => {
    if (!root || trees.length === 0) return;
    const mo = new MutationObserver(() =>
      setTrees((ts) =>
        ts.every((x) => x.pre.isConnected) ? ts : ts.filter((x) => x.pre.isConnected),
      ),
    );
    mo.observe(root, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [root, trees.length]);

  const showTree = (pre: HTMLElement, value: unknown) => {
    const host = document.createElement('div');
    host.className = 'ck-json';
    host.dataset.reactHost = '';
    pre.after(host);
    pre.classList.add('ck-hidden');
    setTrees((ts) => [...ts, { pre, host, value }]);
  };
  const showRaw = (tree: Tree) => {
    tree.pre.classList.remove('ck-hidden');
    setTrees((ts) => ts.filter((x) => x !== tree));
    // After React has unmounted the portal.
    window.requestAnimationFrame(() => tree.host.remove());
  };

  const extra = (target: ReaderTarget, close: () => void): ReactNode => {
    if (target.kind === 'table')
      return (
        <ChipAction
          icon={Expand}
          label={t('chatView.table.expand')}
          title={t('chatView.table.expandHint')}
          onClick={() => {
            setTable(readTable(target.el));
            close();
          }}
        />
      );
    if (target.kind !== 'code-block') return null;
    const pre = target.el;
    const code = pre.querySelector('code')?.textContent ?? pre.textContent ?? '';
    const json = target.lang === 'json' || !target.lang ? parseJsonTree(code) : undefined;
    const wrapped = pre.classList.contains('ck-wrap');
    return (
      <>
        <ChipAction
          icon={WrapText}
          label={wrapped ? t('chatView.code.unwrap') : t('chatView.code.wrap')}
          iconOnly
          onClick={() => {
            pre.classList.toggle('ck-wrap');
            close();
          }}
        />
        {json !== undefined && (
          <ChipAction
            icon={Braces}
            label={t('chatView.code.tree')}
            onClick={() => {
              showTree(pre, json);
              close();
            }}
          />
        )}
        <ChipAction
          icon={MessageSquareQuote}
          label={t('chatView.code.quote')}
          title={t('chatView.code.quoteHint')}
          onClick={() => {
            const turn = Number(
              pre.closest<HTMLElement>('[data-cockpit-turn]')?.dataset.cockpitTurn,
            );
            const fence = code.includes('```') ? '~~~' : '```';
            onQuote({
              text: `${fence}${target.lang ?? ''}\n${code.replace(/\n$/, '')}\n${fence}`,
              turn: Number.isFinite(turn) && turn > 0 ? turn : 1,
            });
            close();
          }}
        />
      </>
    );
  };

  return (
    <>
      <ReaderActions root={root} scope={SCOPE} zoomImages={false} extra={extra} />
      {trees.map((tree, i) =>
        createPortal(
          <div className="rounded-[0.6rem] border border-hairline bg-card p-2.5">
            <div className="mb-1 flex justify-end">
              <button
                type="button"
                onClick={() => showRaw(tree)}
                className="inline-flex items-center gap-1 rounded-control px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <Braces className="size-3.5" aria-hidden />
                {t('chatView.code.raw')}
              </button>
            </div>
            <JsonTree value={tree.value} />
          </div>,
          tree.host,
          String(i),
        ),
      )}
      <TableOverlay data={table} onClose={() => setTable(null)} />
    </>
  );
}

function ChipAction({
  icon: Icon,
  label,
  title,
  onClick,
  iconOnly,
}: {
  icon: typeof Expand;
  label: string;
  title?: string;
  onClick: () => void;
  iconOnly?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title ?? label}
      onClick={onClick}
      className={iconOnly ? `${CHIP_BUTTON} w-7 justify-center px-0` : CHIP_BUTTON}
    >
      <Icon aria-hidden className="size-3.5" />
      {!iconOnly && <span>{label}</span>}
    </button>
  );
}

/**
 * Marks each agent table that fills its column and wants more (`.is-wide`), so the CSS lets it bleed out to the
 * scroller's width. Measured without the class, again on every change of the chat or its size.
 */
function useWideTables(root: HTMLElement | null) {
  useEffect(() => {
    if (!root) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        for (const box of root.querySelectorAll<HTMLElement>('.ck-prose:not(.ck-user) .md-table')) {
          const table = box.querySelector('table');
          const column = box.parentElement?.clientWidth ?? 0;
          if (!table || !column) continue;
          // The table's natural width: every cell on one line.
          table.style.width = 'max-content';
          table.style.minWidth = '0';
          const natural = table.offsetWidth;
          table.style.width = '';
          table.style.minWidth = '';
          box.classList.toggle('is-wide', natural > column + 2);
        }
      });
    };
    measure();
    const mo = new MutationObserver((records) => {
      // New content only: class and style changes are attribute records, not observed.
      if (records.some((r) => r.addedNodes.length > 0)) measure();
    });
    mo.observe(root, { childList: true, subtree: true });
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    return () => {
      cancelAnimationFrame(frame);
      mo.disconnect();
      ro.disconnect();
    };
  }, [root]);
}
