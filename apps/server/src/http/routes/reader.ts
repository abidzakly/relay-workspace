import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import {
  READER_FILE_MAX,
  ReaderCreateSchema,
  ReaderIdParamSchema,
  ReaderUpdateSchema,
  readerFileKindOf,
  type ReaderFileKind,
} from '@relay/shared';
import type { ReaderService } from '../../services/readerService';
import { HttpError, parseWith, wrapAction as wrap } from '../errors';

/** A document's text plus JSON framing; the default body limit is 1 MB. */
const BODY_LIMIT = 2 * 1024 * 1024;

const MEDIA_TYPES: Record<ReaderFileKind, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

function contentDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^\w .+-]/g, '_');
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `inline; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/**
 * Reader library:
 *  - GET    /api/reader            the documents, newest change first (no bodies)
 *  - GET    /api/reader/:id        one document
 *  - POST   /api/reader            { title, format, body }
 *  - PATCH  /api/reader/:id        { title?, format?, body?, lastPos? }
 *  - DELETE /api/reader/:id        the document and its original file
 *  - PUT    /api/reader/:id/file   the original PDF / Word / Excel file, as raw bytes; `x-file-name` (URI-encoded)
 *  - GET    /api/reader/:id/file   that original
 */
export function registerReaderRoutes(app: FastifyInstance, deps: { reader: ReaderService }): void {
  const { reader } = deps;
  const idOf = (params: unknown) => parseWith(ReaderIdParamSchema, params).id;
  app.get('/api/reader', async () => reader.list());
  app.get('/api/reader/:id', async (req) => wrap(async () => reader.get(idOf(req.params))));
  app.post('/api/reader', { bodyLimit: BODY_LIMIT }, async (req) => {
    const body = parseWith(ReaderCreateSchema, req.body);
    return reader.create(body);
  });
  app.patch('/api/reader/:id', { bodyLimit: BODY_LIMIT }, async (req) => {
    const id = idOf(req.params);
    const patch = parseWith(ReaderUpdateSchema, req.body);
    return wrap(async () => reader.update(id, patch));
  });
  app.delete('/api/reader/:id', async (req) => {
    await reader.remove(idOf(req.params));
    return { ok: true };
  });

  app.get('/api/reader/:id/file', async (req, reply) => {
    const id = idOf(req.params);
    const doc = await wrap(async () => reader.get(id));
    const path = reader.filePath(id);
    const info = path && doc.file ? await stat(path).catch(() => null) : null;
    if (!path || !doc.file || !info?.isFile())
      throw new HttpError(404, 'reader_file_not_found', 'This document has no original file.');
    return reply
      .header('content-type', MEDIA_TYPES[doc.file.kind])
      .header('content-length', info.size)
      .header('content-disposition', contentDisposition(doc.file.name))
      .header('cache-control', 'private, max-age=3600')
      .send(createReadStream(path));
  });

  // Raw bytes only in this scope: the rest of the API keeps refusing bodies it cannot parse.
  void app.register(async (scope) => {
    scope.addContentTypeParser(
      'application/octet-stream',
      { parseAs: 'buffer', bodyLimit: READER_FILE_MAX },
      (_req, body, done) => done(null, body),
    );
    scope.put('/api/reader/:id/file', { bodyLimit: READER_FILE_MAX }, async (req) => {
      const id = idOf(req.params);
      const raw = req.headers['x-file-name'];
      let name = '';
      try {
        name = typeof raw === 'string' ? decodeURIComponent(raw).trim().slice(0, 255) : '';
      } catch {
        name = '';
      }
      const kind = readerFileKindOf(name);
      if (!kind) throw new HttpError(400, 'reader_file_kind', 'Only PDF, Word and Excel files.');
      if (!Buffer.isBuffer(req.body) || req.body.length === 0)
        throw new HttpError(400, 'reader_file_empty', 'The file is empty.');
      const data = req.body;
      return wrap(async () => reader.saveFile(id, { kind, name }, data));
    });
  });
}
