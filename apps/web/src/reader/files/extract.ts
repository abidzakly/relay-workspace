import type { ReaderFileKind } from '@relay/shared';
import type { TFunction } from 'i18next';
import { fitBody } from './markdownText';

/**
 * The text of a PDF, Word or Excel file as Markdown, for the Reader's reading view. Runs in the browser with no AI:
 * the original is kept as well and shown in its own layout. Each parser loads only when its kind is opened.
 */
export async function extractMarkdown(
  file: File,
  kind: ReaderFileKind,
  t: TFunction,
  /** Pages read so far, for a PDF; Word and Excel read in one go. */
  onPage?: (done: number, total: number) => void,
): Promise<string> {
  const data = await file.arrayBuffer();
  let md: string;
  if (kind === 'pdf') {
    const { pdfToMarkdown } = await import('./pdfText');
    md = await pdfToMarkdown(data, (n) => t('shell.reader.files.page', { n }), onPage);
  } else if (kind === 'docx') {
    const { docxToMarkdown } = await import('./docxText');
    md = await docxToMarkdown(data);
  } else {
    const { xlsxToMarkdown } = await import('./xlsxText');
    md = await xlsxToMarkdown(
      data,
      (rows, cols) => t('shell.reader.files.sheetCut', { rows, cols }),
      t('shell.reader.files.sheetEmpty'),
    );
  }
  return fitBody(md, t('shell.reader.files.textCut'));
}
