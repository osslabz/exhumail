import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';

export type StorageMode = 'opfs-sahpool' | 'memory';

export interface OpenedDatabase {
  db: Database;
  storage: StorageMode;
  fallbackReason?: string;
}

export async function openDatabase(
  sqlite3: Sqlite3Static,
  fileName: string,
): Promise<OpenedDatabase> {
  try {
    const pool = await sqlite3.installOpfsSAHPoolVfs({
      name: 'exhumail-sahpool',
    });
    return { db: new pool.OpfsSAHPoolDb(fileName), storage: 'opfs-sahpool' };
  } catch (error) {
    const cause = error instanceof Error ? error : new Error(String(error));
    return {
      db: new sqlite3.oo1.DB(':memory:'),
      storage: 'memory',
      fallbackReason: `${cause.name}: ${cause.message}`,
    };
  }
}
