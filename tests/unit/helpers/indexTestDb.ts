import type { Database } from '@sqlite.org/sqlite-wasm';
import { migrate } from '../../../src/core/index/schema';
import type { HashFunction } from '../../../src/core/parse/contentHash';
import { initSqliteModule } from '../../../src/core/search/sqliteModule';

export const sha256: HashFunction = (data) =>
  crypto.subtle.digest('SHA-256', data);

const silent = () => undefined;

export async function openTestDatabase(): Promise<Database> {
  const sqlite3 = await initSqliteModule({ print: silent, printErr: silent });
  const db = new sqlite3.oo1.DB(':memory:');
  migrate(db);
  return db;
}
