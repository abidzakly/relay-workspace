import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { desc, eq, sql } from 'drizzle-orm';
import type {
  ReaderCreate,
  ReaderDoc,
  ReaderDocSummary,
  ReaderFile,
  ReaderFileKind,
  ReaderUpdate,
} from '@relay/shared';
import type { AppDb } from '../db';
import { readerDocs } from '../db/schema';
import { ActionError } from './actionError';

/** Where originals live under the data dir: `<data>/reader-files/<doc id>`. */
export const READER_FILES_DIR = 'reader-files';

type FileCols = {
  fileKind: ReaderFileKind | null;
  fileName: string | null;
  fileSize: number | null;
};

const fileOf = (r: FileCols): ReaderFile | null =>
  r.fileKind && r.fileName !== null && r.fileSize !== null
    ? { kind: r.fileKind, name: r.fileName, size: r.fileSize }
    : null;

/**
 * Reader library: CRUD over `reader_docs`. A document made from a PDF, Word or Excel file also keeps the original
 * (`dataDir/reader-files/<id>`), shown in its own layout beside the extracted text. Without a `dataDir` no originals
 * are kept.
 */
export class ReaderService {
  constructor(private readonly d: { store: AppDb; dataDir?: string; now?: () => number }) {}

  private now(): number {
    return (this.d.now ?? Date.now)();
  }

  /** The original's path; ids are UUIDs (checked by the routes), so it cannot leave the folder. */
  filePath(id: string): string | null {
    return this.d.dataDir ? join(this.d.dataDir, READER_FILES_DIR, id) : null;
  }

  list(): ReaderDocSummary[] {
    return this.d.store.db
      .select({
        id: readerDocs.id,
        title: readerDocs.title,
        format: readerDocs.format,
        size: sql<number>`length(${readerDocs.body})`,
        lastPos: readerDocs.lastPos,
        fileKind: readerDocs.fileKind,
        fileName: readerDocs.fileName,
        fileSize: readerDocs.fileSize,
        createdAt: readerDocs.createdAt,
        updatedAt: readerDocs.updatedAt,
      })
      .from(readerDocs)
      .orderBy(desc(readerDocs.updatedAt))
      .all()
      .map(({ fileKind, fileName, fileSize, ...r }) => ({
        ...r,
        file: fileOf({ fileKind, fileName, fileSize }),
      }));
  }

  get(id: string): ReaderDoc {
    const row = this.d.store.db.select().from(readerDocs).where(eq(readerDocs.id, id)).get();
    if (!row) throw new ActionError(404, 'reader_not_found', 'This document is gone.');
    const { fileKind, fileName, fileSize, ...r } = row;
    return { ...r, size: r.body.length, file: fileOf({ fileKind, fileName, fileSize }) };
  }

  create(input: Required<ReaderCreate>): ReaderDoc {
    const id = randomUUID();
    const t = this.now();
    this.d.store.db
      .insert(readerDocs)
      .values({ id, ...input, lastPos: 0, createdAt: t, updatedAt: t })
      .run();
    return this.get(id);
  }

  update(id: string, patch: ReaderUpdate): ReaderDoc {
    this.get(id);
    // Saving the reading position is not an edit: the library stays ordered by real changes.
    const edited =
      patch.title !== undefined || patch.body !== undefined || patch.format !== undefined;
    this.d.store.db
      .update(readerDocs)
      .set({ ...patch, ...(edited ? { updatedAt: this.now() } : {}) })
      .where(eq(readerDocs.id, id))
      .run();
    return this.get(id);
  }

  /** Keeps `data` as the document's original, replacing any earlier one. */
  async saveFile(
    id: string,
    file: { kind: ReaderFileKind; name: string },
    data: Buffer,
  ): Promise<ReaderDoc> {
    this.get(id);
    const path = this.filePath(id);
    if (!path)
      throw new ActionError(503, 'reader_files_off', 'This server keeps no original files.');
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(`${path}.part`, data);
    await rename(`${path}.part`, path);
    this.d.store.db
      .update(readerDocs)
      .set({ fileKind: file.kind, fileName: file.name, fileSize: data.length })
      .where(eq(readerDocs.id, id))
      .run();
    return this.get(id);
  }

  async remove(id: string): Promise<void> {
    this.d.store.db.delete(readerDocs).where(eq(readerDocs.id, id)).run();
    const path = this.filePath(id);
    if (path) await rm(path, { force: true });
  }
}
