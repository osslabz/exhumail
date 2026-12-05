import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { installStoragePool, type StorageStatus } from '../worker/storagePool';

export type StorageMode = Exclude<StorageStatus['mode'], 'locked'>;

export const PROBE_STORAGE_POOL_NAME = 'exhumail-probe-sahpool';

export interface OpenedDatabase {
  db: Database;
  storage: StorageMode;
  fallbackReason?: string;
}

export async function openDatabase(
  sqlite3: Sqlite3Static,
  fileName: string,
): Promise<OpenedDatabase> {
  const { status, pool } = await installStoragePool(
    sqlite3,
    PROBE_STORAGE_POOL_NAME,
  );
  if (pool) {
    return { db: new pool.OpfsSAHPoolDb(fileName), storage: 'opfs-sahpool' };
  }
  return {
    db: new sqlite3.oo1.DB(':memory:'),
    storage: 'memory',
    fallbackReason: 'reason' in status ? status.reason : undefined,
  };
}
