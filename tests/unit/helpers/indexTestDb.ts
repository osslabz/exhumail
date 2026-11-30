import type { Database } from '@sqlite.org/sqlite-wasm';
import { migrate } from '../../../src/core/index/schema';
import { initSqliteModule } from '../../../src/core/search/sqliteModule';

const silent = () => undefined;

export async function openTestDatabase(): Promise<Database> {
  const sqlite3 = await initSqliteModule({ print: silent, printErr: silent });
  const db = new sqlite3.oo1.DB(':memory:');
  migrate(db);
  return db;
}
