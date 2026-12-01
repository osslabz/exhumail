import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { trackTransactions } from '../core/index/transaction';
import type { installStoragePool } from './storagePool';

export type InstalledStorage = Awaited<ReturnType<typeof installStoragePool>>;

export type OpenedIndexDatabase =
  | { kind: 'opened'; db: Database; storage: 'opfs-sahpool' | 'memory' }
  | { kind: 'locked'; reason: string }
  | { kind: 'missing' };

export interface OpenIndexOptions {
  /** Opens an index that already exists and never creates one. */
  existingOnly?: boolean;
}

const ARCHIVE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// The database file, its journal and one spare, on top of the files already in the pool.
const POOL_SLOTS_PER_DATABASE = 3;
const MIN_POOL_CAPACITY = 6;

export function indexDatabaseFileName(archiveId: string): string {
  if (!ARCHIVE_ID.test(archiveId)) {
    throw new RangeError(`Archive id is not a slug: "${archiveId}"`);
  }
  return `/exhumail-${archiveId}.sqlite3`;
}

export async function openIndexDatabase(
  sqlite3: Sqlite3Static,
  { status, pool }: InstalledStorage,
  archiveId: string,
  { existingOnly = false }: OpenIndexOptions = {},
): Promise<OpenedIndexDatabase> {
  const fileName = indexDatabaseFileName(archiveId);
  if (status.mode === 'locked') {
    return { kind: 'locked', reason: status.reason };
  }
  // Memory storage keeps nothing between sessions, so there is never an index to find.
  if (existingOnly && !pool?.getFileNames().includes(fileName)) {
    return { kind: 'missing' };
  }
  let db: Database;
  if (pool) {
    await pool.reserveMinimumCapacity(
      Math.max(
        MIN_POOL_CAPACITY,
        pool.getFileCount() + POOL_SLOTS_PER_DATABASE,
      ),
    );
    db = new pool.OpfsSAHPoolDb(fileName);
  } else {
    db = new sqlite3.oo1.DB(':memory:');
  }
  trackTransactions(sqlite3, db);
  try {
    // Temp tables must not take pool slots.
    db.exec('PRAGMA temp_store = MEMORY');
    db.exec('PRAGMA synchronous = NORMAL');
    // The 100k working set exceeds the 16 MiB default cache; the pool holds exclusive handles anyway.
    db.exec('PRAGMA cache_size = -65536');
    db.exec('PRAGMA locking_mode = EXCLUSIVE');
  } catch (error) {
    db.close();
    throw error;
  }
  return {
    kind: 'opened',
    db,
    storage: pool ? 'opfs-sahpool' : 'memory',
  };
}
