import type { Cell, Workbook, Worksheet } from 'exceljs';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { DocLoader } from './DocLoader';
import { reportLoad, useLoadProgress } from './progress';
import { loadWorkbook, visibleSheets } from './xlsxText';

const PAGE_ROWS = 500;

/** `FFRRGGBB` as CSS, or undefined for theme colours and the like. */
const argb = (c?: { argb?: string }) =>
  c?.argb && /^[0-9a-f]{8}$/i.test(c.argb) ? `#${c.argb.slice(2)}` : undefined;

const colName = (n: number) => {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26))
    s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
};

/** `A1:C3` as row/column numbers. */
function parseRange(r: string) {
  const m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(r.replace(/\$/g, ''));
  if (!m) return null;
  const col = (s: string) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  return { r1: Number(m[2]), c1: col(m[1]!), r2: Number(m[4]), c2: col(m[3]!) };
}

/** The cell's own look: fill, font weight / style / colour, alignment, wrapping. */
function cellStyle(cell: Cell): CSSProperties {
  const s: CSSProperties = {};
  const fill = cell.fill;
  if (fill?.type === 'pattern' && fill.pattern === 'solid') {
    const bg = argb(fill.fgColor);
    if (bg) {
      s.background = bg;
      // A filled cell keeps the dark ink it was made with, in either theme.
      s.color = '#1a1a1a';
    }
  }
  const font = cell.font;
  if (font?.bold) s.fontWeight = 600;
  if (font?.italic) s.fontStyle = 'italic';
  if (font?.underline) s.textDecoration = 'underline';
  if (font?.strike) s.textDecoration = 'line-through';
  const ink = argb(font?.color);
  // Plain black is the default ink: left to the theme so dark mode stays readable.
  if (ink && !/^#0{6}$/.test(ink)) s.color = ink;
  const a = cell.alignment;
  if (a?.horizontal === 'center' || a?.horizontal === 'centerContinuous') s.textAlign = 'center';
  else if (a?.horizontal === 'right') s.textAlign = 'right';
  else if (a?.horizontal === 'left') s.textAlign = 'left';
  else if (typeof cell.value === 'number' || cell.value instanceof Date) s.textAlign = 'right';
  if (a?.vertical === 'top') s.verticalAlign = 'top';
  else if (a?.vertical === 'middle') s.verticalAlign = 'middle';
  if (a?.wrapText) s.whiteSpace = 'pre-wrap';
  return s;
}

/**
 * An Excel workbook in its own layout: one tab per sheet, cells with their widths, fills, fonts and merges, Excel's
 * column letters and row numbers. Long sheets show 500 rows at a time.
 */
export function XlsxGrid({ id, data }: { id: string; data: ArrayBuffer }) {
  const { t } = useTranslation();
  const progress = useLoadProgress(id);
  const [wb, setWb] = useState<Workbook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);

  useEffect(() => {
    let gone = false;
    reportLoad(id, { stage: 'parse' });
    loadWorkbook(data)
      .then((w) => {
        if (gone) return;
        reportLoad(id, { stage: 'layout' });
        setWb(w);
      })
      .catch((e: unknown) => {
        if (gone) return;
        reportLoad(id, null);
        setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      gone = true;
      reportLoad(id, null);
    };
  }, [id, data]);

  // The grid is on screen once the frame after it renders has painted.
  useEffect(() => {
    if (!wb) return;
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => reportLoad(id, null)));
    return () => cancelAnimationFrame(raf);
  }, [id, wb]);

  if (error)
    return (
      <p className="p-6 text-sm text-destructive">
        {t('shell.reader.files.openFailed', { message: error })}
      </p>
    );
  if (!wb) return <DocLoader shape="xlsx" progress={progress ?? { stage: 'parse' }} />;
  const sheets = visibleSheets(wb);
  const sheet = sheets[Math.min(active, sheets.length - 1)];
  return (
    <div className="grid min-w-0 gap-3 pb-16">
      {sheets.length > 1 && (
        <div
          role="tablist"
          aria-label={t('shell.reader.files.sheets')}
          className="flex flex-wrap gap-1"
        >
          {sheets.map((s, i) => (
            <Button
              key={s.id}
              role="tab"
              size="sm"
              aria-selected={s === sheet}
              variant={s === sheet ? 'default' : 'outline'}
              onClick={() => setActive(i)}
            >
              {s.name}
            </Button>
          ))}
        </div>
      )}
      {sheet && <SheetTable key={sheet.id} sheet={sheet} />}
    </div>
  );
}

function SheetTable({ sheet }: { sheet: Worksheet }) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(PAGE_ROWS);
  const rows = sheet.rowCount;
  const cols = sheet.columnCount;

  // Merged ranges: the top-left cell spans, the rest are skipped.
  const { spans, covered } = useMemo(() => {
    const spans = new Map<string, { rowSpan: number; colSpan: number }>();
    const covered = new Set<string>();
    for (const m of sheet.model.merges ?? []) {
      const r = parseRange(m);
      if (!r) continue;
      spans.set(`${r.r1}:${r.c1}`, { rowSpan: r.r2 - r.r1 + 1, colSpan: r.c2 - r.c1 + 1 });
      for (let y = r.r1; y <= r.r2; y++)
        for (let x = r.c1; x <= r.c2; x++) if (y !== r.r1 || x !== r.c1) covered.add(`${y}:${x}`);
    }
    return { spans, covered };
  }, [sheet]);

  const colIdx = useMemo(
    () => Array.from({ length: cols }, (_, i) => i + 1).filter((c) => !sheet.getColumn(c).hidden),
    [sheet, cols],
  );

  if (rows === 0 || cols === 0)
    return (
      <p className="p-6 text-sm text-muted-foreground">{t('shell.reader.files.sheetEmpty')}</p>
    );

  const last = Math.min(rows, shown);
  return (
    <div className="max-h-[calc(100dvh-12rem)] overflow-auto rounded-surface border border-hairline bg-card">
      <table className="reader-xlsx border-separate border-spacing-0 text-sm">
        <colgroup>
          <col style={{ width: 48 }} />
          {colIdx.map((c) => (
            <col
              key={c}
              style={{ width: Math.round((sheet.getColumn(c).width ?? 8.43) * 7 + 5) }}
            />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th className="xl-corner" />
            {colIdx.map((c) => (
              <th key={c} scope="col" className="xl-head">
                {colName(c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: last }, (_, i) => i + 1).map((r) => {
            const row = sheet.getRow(r);
            if (row.hidden) return null;
            return (
              <tr
                key={r}
                style={row.height ? { height: Math.round((row.height * 4) / 3) } : undefined}
              >
                <th scope="row" className="xl-rownum">
                  {r}
                </th>
                {colIdx.map((c) => {
                  const key = `${r}:${c}`;
                  if (covered.has(key)) return null;
                  const cell = row.getCell(c);
                  const span = spans.get(key);
                  return (
                    <td
                      key={c}
                      rowSpan={span?.rowSpan}
                      colSpan={span?.colSpan}
                      className={cn('xl-cell', span && 'xl-merged')}
                      style={cellStyle(cell)}
                    >
                      {cell.text}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows > last && (
        <div className="sticky left-0 flex items-center gap-3 p-3 text-sm text-muted-foreground">
          {t('shell.reader.files.rowsShown', { shown: last, total: rows })}
          <Button size="sm" variant="outline" onClick={() => setShown((s) => s + PAGE_ROWS)}>
            {t('shell.reader.files.moreRows')}
          </Button>
        </div>
      )}
    </div>
  );
}
