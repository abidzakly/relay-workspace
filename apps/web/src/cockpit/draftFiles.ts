import type { AttachFile } from './attachments';

/**
 * The files of a Start draft, kept in this browser's IndexedDB (localStorage holds only text). Each file belongs to an
 * owner: a card (`card:<id>`) or an order brief (`order:<id>`). Storage can be full or blocked: a draft is only a
 * convenience, so every failure is swallowed and the files are simply not kept.
 */

const DB = 'relay.startDrafts';
const STORE = 'files';

interface Row {
  id: string;
  owner: string;
  name: string;
  type: string;
  lastModified: number;
  blob: Blob;
}

let opening: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const s = req.result.createObjectStore(STORE, { keyPath: 'id' });
      s.createIndex('owner', 'owner');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB unavailable'));
  }).catch((e: unknown) => {
    opening = null;
    throw e;
  });
  return opening;
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
  });

const ownerIds = (s: IDBObjectStore, owner: string) =>
  new Promise<string[]>((resolve, reject) => {
    const req = s.index('owner').getAllKeys(owner);
    req.onsuccess = () => resolve(req.result as string[]);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed'));
  });

/** What each owner holds now, so an unchanged file list is not written again. */
const known = new Map<string, string>();
const signature = (files: readonly AttachFile[]) => files.map((f) => f.id).join('\n');

/** Makes the owner's stored files match `files`: adds the new ones, deletes the removed ones. */
export async function syncDraftFiles(owner: string, files: readonly AttachFile[]): Promise<void> {
  const sig = signature(files);
  if (known.get(owner) === sig) return;
  try {
    const d = await db();
    const read = d.transaction(STORE, 'readonly');
    const have = new Set(await ownerIds(read.objectStore(STORE), owner));
    const tx = d.transaction(STORE, 'readwrite');
    const s = tx.objectStore(STORE);
    const keep = new Set(files.map((f) => f.id));
    for (const id of have) if (!keep.has(id)) s.delete(id);
    for (const f of files) {
      if (have.has(f.id)) continue;
      const row: Row = {
        id: f.id,
        owner,
        name: f.file.name,
        type: f.file.type,
        lastModified: f.file.lastModified,
        blob: f.file,
      };
      s.put(row);
    }
    await done(tx);
    known.set(owner, sig);
  } catch {
    // Not kept: the rest of the draft still is.
  }
}

/** The owner's stored files, in the order they were added, with fresh thumbnails. */
export async function loadDraftFiles(owner: string, ids: readonly string[]): Promise<AttachFile[]> {
  if (ids.length === 0) return [];
  try {
    const d = await db();
    const s = d.transaction(STORE, 'readonly').objectStore(STORE);
    const rows = await Promise.all(
      ids.map(
        (id) =>
          new Promise<Row | undefined>((resolve) => {
            const req = s.get(id);
            req.onsuccess = () => resolve(req.result as Row | undefined);
            req.onerror = () => resolve(undefined);
          }),
      ),
    );
    const files = rows
      .filter((r): r is Row => !!r && r.owner === owner)
      .map((r) => {
        const file = new File([r.blob], r.name, { type: r.type, lastModified: r.lastModified });
        return {
          id: r.id,
          file,
          preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
        };
      });
    known.set(owner, signature(files));
    return files;
  } catch {
    return [];
  }
}

/** Forgets every file of the owner. */
export function clearDraftFiles(owner: string): Promise<void> {
  return syncDraftFiles(owner, []);
}
