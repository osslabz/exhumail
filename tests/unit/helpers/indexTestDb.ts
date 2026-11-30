import type { Database } from '@sqlite.org/sqlite-wasm';
import { migrate } from '../../../src/core/index/schema';
import { trackTransactions } from '../../../src/core/index/transaction';
import { initSqliteModule } from '../../../src/core/search/sqliteModule';

const silent = () => undefined;

export async function openTestDatabase(): Promise<Database> {
  const sqlite3 = await initSqliteModule({ print: silent, printErr: silent });
  const db = new sqlite3.oo1.DB(':memory:');
  trackTransactions(sqlite3, db);
  migrate(db);
  return db;
}
