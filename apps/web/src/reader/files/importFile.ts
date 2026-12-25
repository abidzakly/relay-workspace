import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  READER_BODY_MAX,
  READER_FILE_MAX,
  readerFileKindOf,
  readerTitleOf,
  type ReaderDoc,
  type ReaderDocSummary,
} from '@relay/shared';
import { del, describeError, get, patch, post } from '@/lib/api';
import { readerKeys, uploadReaderFile } from '@/lib/readerApi';
import { useDuplicateAsk } from './DuplicateDialog';

/** What the Reader opens: Markdown and text as they are, PDF / Word / Excel kept as originals with their text. */
export const READER_ACCEPT = [
  '.md',
  '.markdown',
  '.mdx',
  '.txt',
  '.pdf',
  '.docx',
  '.xlsx',
  'text/markdown',
  'text/plain',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
] as const;

/** At most this many files in one drop: two fill the side-by-side view. */
export const READER_DROP_MAX = 2;

/** One step of an import as the user sees it. */
export interface ImportStep {
  label: string;
  /** 0–1 when counted (pages read), null for an open-ended step. */
  fraction: number | null;
}

const baseName = (name: string) => name.replace(/\.[^.]+$/, '') || name;

/** A file read and ready to save: its title, format and text, and the original to keep (if any). */
interface Prepared {
  title: string;
  format: 'md' | 'txt';
  body: string;
  original: File | null;
}

/**
 * Adds dropped or picked files to the library and answers their ids, in order. Markdown and text go in as they are. A
 * PDF, Word or Excel file has its text taken out in the browser (no AI), then the document is saved and the original
 * uploaded beside it; a failed upload takes the half-made document away again.
 *
 * A file the library already has (the same original file name, or a text document with the same title) is not added
 * twice: a dialog asks to replace that document's text and original, or to skip and use the one already there. Render
 * `duplicateDialog` wherever the hook is used.
 */
export function useImportReaderFile() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { askDuplicate, duplicateDialog } = useDuplicateAsk();
  /** What the import is doing, for `TaskLine`: a line, and a fraction when it can be counted. */
  const [busy, setBusy] = useState<ImportStep | null>(null);
  const [error, setError] = useState<string | null>(null);

  const prepare = async (file: File): Promise<Prepared> => {
    const kind = readerFileKindOf(file.name);
    if (!kind) {
      if (file.size > READER_BODY_MAX) throw new Error(t('shell.upload.readerTooLarge'));
      const body = await file.text();
      return {
        title: readerTitleOf(body, baseName(file.name)),
        format: /\.(md|markdown|mdx)$/i.test(file.name) ? 'md' : 'txt',
        body,
        original: null,
      };
    }
    if (file.size > READER_FILE_MAX) throw new Error(t('shell.reader.files.tooLarge'));
    setBusy({ label: t('shell.reader.files.extracting', { name: file.name }), fraction: null });
    const { extractMarkdown } = await import('./extract');
    let last = 0;
    const text = await extractMarkdown(file, kind, t, (done, total) => {
      const now = performance.now();
      if (now - last < 60 && done < total - 1) return;
      last = now;
      setBusy({
        label: t('shell.reader.loading.extractPages', { name: file.name, done: done + 1, total }),
        fraction: total ? (done + 1) / total : null,
      });
    });
    return {
      title: baseName(file.name).slice(0, 200),
      format: 'md',
      body: text.trim() ? text : `> ${t('shell.reader.files.noText')}\n`,
      original: file,
    };
  };

  /** The library entry this file would duplicate, if any. */
  const duplicateOf = (library: ReaderDocSummary[], file: File, p: Prepared) => {
    const name = file.name.toLowerCase();
    return p.original
      ? library.find((d) => d.file?.name.toLowerCase() === name)
      : library.find((d) => !d.file && d.title === p.title);
  };

  const save = async (p: Prepared, replace: ReaderDocSummary | null): Promise<string> => {
    setBusy({
      label: p.original ? t('shell.reader.files.uploading') : t('shell.reader.files.saving'),
      fraction: null,
    });
    if (replace) {
      // The document keeps its title (it may have been renamed) and its place in the reading list.
      let doc = await patch<ReaderDoc>(`/api/reader/${replace.id}`, {
        format: p.format,
        body: p.body,
      });
      if (p.original) doc = await uploadReaderFile(replace.id, p.original);
      qc.setQueryData(readerKeys.doc(doc.id), doc);
      void qc.invalidateQueries({ queryKey: ['reader', 'file', doc.id] });
      return doc.id;
    }
    const created = await post<ReaderDoc>('/api/reader', {
      title: p.title,
      format: p.format,
      body: p.body,
    });
    if (!p.original) {
      qc.setQueryData(readerKeys.doc(created.id), created);
      return created.id;
    }
    try {
      const doc = await uploadReaderFile(created.id, p.original);
      qc.setQueryData(readerKeys.doc(doc.id), doc);
      return doc.id;
    } catch (e) {
      await del(`/api/reader/${created.id}`).catch(() => undefined);
      throw e;
    }
  };

  /** Imports the files one after another; answers the ids that made it (new, replaced or skipped to). */
  const runMany = async (files: File[]): Promise<string[]> => {
    setError(null);
    const ids: string[] = [];
    try {
      const library = await qc.fetchQuery({
        queryKey: readerKeys.list,
        queryFn: () => get<ReaderDocSummary[]>('/api/reader'),
        staleTime: 0,
      });
      const prepared: { file: File; p: Prepared; dup: ReaderDocSummary | undefined }[] = [];
      for (const file of files) {
        const p = await prepare(file);
        prepared.push({ file, p, dup: duplicateOf(library, file, p) });
      }
      setBusy(null);
      const dups = prepared.filter((x) => x.dup).length;
      let n = 0;
      for (const { file, p, dup } of prepared) {
        if (!dup) {
          ids.push(await save(p, null));
          continue;
        }
        n++;
        const choice = await askDuplicate({
          fileName: file.name,
          existing: dup,
          place: dups > 1 ? { n, of: dups } : null,
        });
        ids.push(choice === 'replace' ? await save(p, dup) : dup.id);
      }
    } catch (e) {
      setError(e instanceof Error && !('status' in e) ? e.message : describeError(e));
    } finally {
      setBusy(null);
      void qc.invalidateQueries({ queryKey: readerKeys.list });
    }
    return ids;
  };

  const run = async (file: File): Promise<string | null> => (await runMany([file]))[0] ?? null;

  return { run, runMany, busy, error, setError, duplicateDialog };
}
