import type { Workbook, Worksheet } from 'exceljs';
import { cellMd } from './markdownText';

/** Rows and columns taken into the text per sheet; the original view shows every cell. */
const MAX_ROWS = 2000;
const MAX_COLS = 40;

export async function loadWorkbook(data: ArrayBuffer): Promise<Workbook> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  return wb;
}

/** The sheets a reader sees: hidden ones are left out, as Excel does. */
export const visibleSheets = (wb: Workbook): Worksheet[] =>
  wb.worksheets.filter((s) => s.state !== 'hidden' && s.state !== 'veryHidden');

/**
 * An Excel workbook's text as Markdown: one `##` section per sheet, its cells as a table with the first row as the
 * header. Cells show what Excel shows (the formatted value, a formula's result). `cutNote` marks a sheet cut short.
 */
export async function xlsxToMarkdown(
  data: ArrayBuffer,
  cutNote: (rows: number, cols: number) => string,
  emptyNote: string,
): Promise<string> {
  const wb = await loadWorkbook(data);
  const out: string[] = [];
  for (const sheet of visibleSheets(wb)) {
    out.push(`## ${cellMd(sheet.name)}`, '');
    const rows = Math.min(sheet.actualRowCount ? sheet.rowCount : 0, MAX_ROWS + 1);
    const cols = Math.min(sheet.columnCount, MAX_COLS);
    const grid: string[][] = [];
    for (let r = 1; r <= rows; r++) {
      const row = sheet.getRow(r);
      const cells: string[] = [];
      for (let c = 1; c <= cols; c++) {
        const cell = row.getCell(c);
        // A merged range shows its value once, in its top-left cell.
        const shadow = cell.isMerged && cell.master.address !== cell.address;
        cells.push(shadow ? '' : cellMd(cell.text ?? ''));
      }
      grid.push(cells);
    }
    // Trailing empty rows and columns carry nothing.
    while (grid.length && grid.at(-1)!.every((c) => !c)) grid.pop();
    let width = cols;
    while (width > 0 && grid.every((r) => !r[width - 1])) width--;
    if (grid.length === 0 || width === 0) {
      out.push(`*${emptyNote}*`, '');
      continue;
    }
    const lines = grid.map((r) => `| ${r.slice(0, width).join(' | ')} |`);
    out.push(lines[0]!, `|${' --- |'.repeat(width)}`, ...lines.slice(1), '');
    if (sheet.rowCount > MAX_ROWS + 1 || sheet.columnCount > MAX_COLS)
      out.push(`> ${cutNote(Math.min(sheet.rowCount, MAX_ROWS + 1) - 1, width)}`, '');
  }
  return out.join('\n').trim() + '\n';
}
