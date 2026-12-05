import type { RememberedArchive } from '../../core/archive/archiveIdentity.ts';
import type { ScanFingerprint } from '../../core/archive/scanFingerprint.ts';

export interface ArchiveRecord extends RememberedArchive {
  handle?: FileSystemDirectoryHandle;
  /** The mailboxes of the last scan; absent until a scan stores one. */
  fingerprint?: ScanFingerprint;
  lastOpenedAt: number;
}

const DATABASE_NAME = 'exhumail';
const STORE_NAME = 'archives';

function failure(error: DOMException | null): Error {
  return error ?? new Error('IndexedDB request failed');
}

function settle<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(failure(request.error));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  const request = indexedDB.open(DATABASE_NAME, 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
  };
  return settle(request);
}

async function withDatabase<T>(
  use: (database: IDBDatabase) => Promise<T>,
): Promise<T> {
  const database = await openDatabase();
  try {
    return await use(database);
  } finally {
    database.close();
  }
}

function put(database: IDBDatabase, record: ArchiveRecord): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(failure(transaction.error));
    transaction.objectStore(STORE_NAME).put(record);
  });
}

function remove(database: IDBDatabase, id: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(failure(transaction.error));
    transaction.objectStore(STORE_NAME).delete(id);
  });
}

export function deleteArchive(id: string): Promise<void> {
  return withDatabase((database) => remove(database, id));
}

export function listArchives(): Promise<ArchiveRecord[]> {
  return withDatabase(async (database) => {
    const request: IDBRequest<unknown[]> = database
      .transaction(STORE_NAME)
      .objectStore(STORE_NAME)
      .getAll();
    const records = (await settle(request)) as ArchiveRecord[];
    return records.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
  });
}

export function saveArchive(record: ArchiveRecord): Promise<void> {
  return withDatabase(async (database) => {
    try {
      await put(database, record);
    } catch {
      // Chromium on file:// throws SecurityError and WebKit UnknownError when storing a handle.
      const withoutHandle = { ...record };
      delete withoutHandle.handle;
      await put(database, withoutHandle);
    }
  });
}
