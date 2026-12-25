import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CSRF_HEADER_NAME,
  CSRF_HEADER_VALUE,
  type ReaderCreate,
  type ReaderDoc,
  type ReaderDocSummary,
  type ReaderUpdate,
} from '@relay/shared';
import { reportLoad } from '@/reader/files/progress';
import { ApiError, del, get, patch, post } from './api';
import { i18n } from '@/i18n';
import { onDone } from './actionToasts';

/** Reader library API. */

export const readerKeys = {
  list: ['reader', 'list'] as const,
  doc: (id: string) => ['reader', 'doc', id] as const,
};

export function useReaderList() {
  return useQuery({
    queryKey: readerKeys.list,
    queryFn: () => get<ReaderDocSummary[]>('/api/reader'),
  });
}

export function useReaderDoc(id: string | null) {
  return useQuery({
    queryKey: id ? readerKeys.doc(id) : ['reader', 'doc', 'none'],
    queryFn: () => get<ReaderDoc>(`/api/reader/${id}`),
    enabled: id !== null,
    staleTime: 60_000,
  });
}

export function useCreateReaderDoc() {
  const qc = useQueryClient();
  return useMutation<ReaderDoc, Error, ReaderCreate>({
    meta: { successToast: 'toast.actions.docAdded' },
    mutationFn: (b) => post('/api/reader', b),
    onSuccess: (doc) => {
      qc.setQueryData(readerKeys.doc(doc.id), doc);
      void qc.invalidateQueries({ queryKey: readerKeys.list });
    },
  });
}

/** Where a document's original PDF / Word / Excel file is served. */
export const readerFileUrl = (id: string) => `/api/reader/${id}/file`;

/** Keeps `file` as the document's original: raw bytes, the name in `x-file-name`. */
export async function uploadReaderFile(id: string, file: File): Promise<ReaderDoc> {
  let res: Response;
  try {
    res = await fetch(readerFileUrl(id), {
      method: 'PUT',
      headers: {
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
        'content-type': 'application/octet-stream',
        'x-file-name': encodeURIComponent(file.name),
        accept: 'application/json',
      },
      body: file,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(0, 'network', 'Cannot reach the dashboard server.');
  }
  const body = (await res.json().catch(() => null)) as
    (ReaderDoc & { error?: string; message?: string }) | null;
  if (!res.ok || !body)
    throw new ApiError(
      res.status,
      body?.error ?? `http_${res.status}`,
      body?.message ?? 'Upload failed',
    );
  return body;
}

/**
 * Fetches a document's original, reporting the bytes as they arrive (`reportLoad`, at most every 80 ms) so the
 * loader can show "2.4 of 7.8 MB".
 */
async function downloadReaderFile(id: string): Promise<ArrayBuffer> {
  reportLoad(id, { stage: 'download', unit: 'bytes' });
  const res = await fetch(readerFileUrl(id), { credentials: 'same-origin' });
  if (!res.ok) {
    reportLoad(id, null);
    throw new ApiError(res.status, `http_${res.status}`, 'The original file is missing.');
  }
  const total = Number(res.headers.get('content-length')) || undefined;
  if (!res.body) return res.arrayBuffer();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let done = 0;
  let last = 0;
  for (;;) {
    const r = await reader.read();
    if (r.done) break;
    chunks.push(r.value);
    done += r.value.length;
    const now = performance.now();
    if (now - last > 80) {
      last = now;
      reportLoad(id, { stage: 'download', done, total, unit: 'bytes' });
    }
  }
  const out = new Uint8Array(done);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  reportLoad(id, { stage: 'parse' });
  return out.buffer;
}

/** The original file's bytes, for the layout views; cached by the browser for an hour. */
export function useReaderFile(id: string, enabled: boolean) {
  return useQuery({
    queryKey: ['reader', 'file', id],
    queryFn: () => downloadReaderFile(id),
    enabled,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
  });
}

export function useUpdateReaderDoc(id: string) {
  const qc = useQueryClient();
  return useMutation<ReaderDoc, Error, ReaderUpdate>({
    meta: {
      successToast: onDone<ReaderDoc, ReaderUpdate>((_d, b) =>
        // The edit dialog sends the title. A saved reading position or a ticked task box redraws in place.
        b.title !== undefined ? i18n.t('toast.actions.docSaved') : null,
      ),
    },
    mutationFn: (b) => patch(`/api/reader/${id}`, b),
    onSuccess: (doc, b) => {
      qc.setQueryData(readerKeys.doc(id), doc);
      // A saved reading position does not reorder the library; an edit does.
      if (b.body !== undefined || b.title !== undefined || b.format !== undefined)
        void qc.invalidateQueries({ queryKey: readerKeys.list });
    },
  });
}

/** Saves the reading position quietly: no list refresh, no error surface. */
export const saveReaderPos = (id: string, lastPos: number) =>
  patch<ReaderDoc>(`/api/reader/${id}`, { lastPos }).catch(() => undefined);

/** Deletes several documents (and their originals) at once; answers how many could not be deleted. */
export function useDeleteReaderDocs() {
  const qc = useQueryClient();
  return useMutation<number, Error, string[]>({
    mutationFn: async (ids) => {
      const results = await Promise.allSettled(ids.map((id) => del(`/api/reader/${id}`)));
      results.forEach((r, i) => {
        if (r.status === 'fulfilled') qc.removeQueries({ queryKey: readerKeys.doc(ids[i]!) });
      });
      return results.filter((r) => r.status === 'rejected').length;
    },
    meta: {
      successToast: onDone<number, string[]>((failed, ids) =>
        failed === ids.length
          ? null
          : i18n.t('toast.actions.docsDeleted', { count: ids.length - failed }),
      ),
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: readerKeys.list }),
  });
}

export function useDeleteReaderDoc() {
  const qc = useQueryClient();
  return useMutation<unknown, Error, string>({
    meta: { successToast: 'toast.actions.docDeleted' },
    mutationFn: (id) => del(`/api/reader/${id}`),
    onSuccess: (_r, id) => {
      qc.removeQueries({ queryKey: readerKeys.doc(id) });
      void qc.invalidateQueries({ queryKey: readerKeys.list });
    },
  });
}
