import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

/** A chat table, read once from the page: its header and its rows, as text (to sort and filter) and HTML (to show). */
export interface TableData {
  head: { text: string; html: string }[];
  rows: { text: string; html: string }[][];
}

/** The cells of a rendered table. Its HTML is already sanitized (it came from the page). */
export function readTable(table: HTMLTableElement): TableData {
  const cell = (c: HTMLTableCellElement) => ({
    text: (c.textContent ?? '').trim(),
    html: c.innerHTML,
  });
  const [first, ...rest] = [...table.rows];
  const hasHead = !!first && [...first.cells].every((c) => c.tagName === 'TH');
  return {
    head: hasHead ? [...first.cells].map(cell) : [],
    rows: (hasHead ? rest : [...table.rows]).map((r) => [...r.cells].map(cell)),
  };
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * A table opened large: the whole window, a header that stays on top while the rows scroll, the first column pinned
 * while it scrolls sideways, a click on a header to sort, and a filter over every cell.
 */
export function TableOverlay({ data, onClose }: { data: TableData | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const rows = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    const shown = q
      ? data.rows.filter((r) => r.some((c) => c.text.toLowerCase().includes(q)))
      : data.rows;
    if (!sort) return shown;
    return [...shown].sort(
      (a, b) => collator.compare(a[sort.col]?.text ?? '', b[sort.col]?.text ?? '') * sort.dir,
    );
  }, [data, query, sort]);
  const cycle = (col: number) =>
    setSort((s) => (s?.col !== col ? { col, dir: 1 } : s.dir === 1 ? { col, dir: -1 } : null));

  return (
    <Dialog
      open={data !== null}
      onOpenChange={(o) => {
        if (o) return;
        setQuery('');
        setSort(null);
        onClose();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="flex h-[min(88dvh,60rem)] max-w-[min(96vw,110rem)] flex-col gap-3 p-3 sm:p-4"
      >
        <div className="flex items-center gap-3 pr-8">
          <DialogTitle className="text-sm tracking-normal normal-case">
            {t('chatView.table.title')}
            <span className="ml-2 font-normal text-muted-foreground">
              {t('chatView.table.rows', { count: rows.length })}
            </span>
          </DialogTitle>
          <label className="ml-auto flex h-8 w-64 max-w-[50vw] items-center gap-2 rounded-control border border-input bg-card px-2 focus-within:ring-1 focus-within:ring-ring">
            <Search className="size-3.5 text-muted-foreground" aria-hidden />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('chatView.table.filter')}
              aria-label={t('chatView.table.filter')}
              className="min-w-0 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
        </div>
        <div className="md ck-prose ck-table-big min-h-0 flex-1 overflow-auto rounded-surface border border-hairline bg-card">
          <table className="min-w-full border-separate border-spacing-0 text-sm">
            {data && data.head.length > 0 && (
              <thead>
                <tr>
                  {data.head.map((h, i) => (
                    <th
                      key={i}
                      tabIndex={0}
                      aria-sort={
                        sort?.col === i ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined
                      }
                      onClick={() => cycle(i)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          cycle(i);
                        }
                      }}
                      className={cn(
                        'sticky top-0 z-10 cursor-pointer border-b border-hairline bg-muted px-3 py-2 text-left font-semibold whitespace-nowrap select-none',
                        i === 0 && 'left-0 z-20',
                      )}
                      dangerouslySetInnerHTML={{ __html: h.html }}
                    />
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri} className="even:bg-muted/40 hover:bg-accent/60">
                  {r.map((c, ci) => (
                    <td
                      key={ci}
                      className={cn(
                        'border-b border-hairline px-3 py-2 align-top',
                        ci === 0 && 'sticky left-0 bg-card',
                      )}
                      dangerouslySetInnerHTML={{ __html: c.html }}
                    />
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && (
            <p className="p-4 text-sm text-muted-foreground">{t('chatView.table.noMatch')}</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
