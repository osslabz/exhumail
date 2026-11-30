import sqlite3InitModule from '@sqlite.org/sqlite-wasm';

export async function initSqlite() {
  return sqlite3InitModule();
}
