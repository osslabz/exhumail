import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import type { Sqlite3Static } from '@sqlite.org/sqlite-wasm';

export interface SqliteModuleOptions {
  print?: (message: string) => void;
  printErr?: (message: string) => void;
}

// Upstream leaves these Emscripten options untyped and unsupported: https://github.com/sqlite/sqlite-wasm/issues/120
const init: (options?: SqliteModuleOptions) => Promise<Sqlite3Static> =
  sqlite3InitModule;

export function initSqliteModule(
  options?: SqliteModuleOptions,
): Promise<Sqlite3Static> {
  return init(options);
}
