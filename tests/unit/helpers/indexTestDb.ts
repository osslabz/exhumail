import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { migrate } from '../../../src/core/index/schema';
import { trackTransactions } from '../../../src/core/index/transaction';
import { initSqliteModule } from '../../../src/core/search/sqliteModule';

const silent = () => undefined;

export function initTestSqlite(): Promise<Sqlite3Static> {
  return initSqliteModule({ print: silent, printErr: silent });
}

export function openMigratedDatabase(sqlite3: Sqlite3Static): Database {
  const db = new sqlite3.oo1.DB(':memory:');
  trackTransactions(sqlite3, db);
  migrate(db);
  return db;
}

export async function openTestDatabase(): Promise<Database> {
  return openMigratedDatabase(await initTestSqlite());
}
