import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { prepareSchema } from '../../../src/core/index/schema';
import { trackTransactions } from '../../../src/core/index/transaction';
import { initSqliteModule } from '../../../src/core/search/sqliteModule';

const silent = () => undefined;

export function initTestSqlite(): Promise<Sqlite3Static> {
  return initSqliteModule({ print: silent, printErr: silent });
}

export function openPreparedDatabase(sqlite3: Sqlite3Static): Database {
  const db = new sqlite3.oo1.DB(':memory:');
  trackTransactions(sqlite3, db);
  prepareSchema(db);
  return db;
}

export async function openTestDatabase(): Promise<Database> {
  return openPreparedDatabase(await initTestSqlite());
}

export function storeMeta(db: Database, meta: Record<string, string>): void {
  db.exec(`CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  for (const [key, value] of Object.entries(meta)) {
    db.exec({ sql: `INSERT INTO meta VALUES (?, ?)`, bind: [key, value] });
  }
}
