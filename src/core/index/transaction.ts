import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';

// The autocommit check needs the module's `capi`, which a `Database` does not expose.
const autocommitChecks = new WeakMap<Database, () => boolean>();

/** Every database that runs `inTransaction` is registered once, by whoever opened it. */
export function trackTransactions(sqlite3: Sqlite3Static, db: Database): void {
  autocommitChecks.set(
    db,
    () =>
      db.pointer === undefined ||
      sqlite3.capi.sqlite3_get_autocommit(db.pointer) !== 0,
  );
}

// Works around oo1 transaction()'s unconditional ROLLBACK, which masks the original error; upstream report pending.
export function inTransaction<T>(db: Database, work: () => T): T {
  const isAutocommit = autocommitChecks.get(db);
  if (isAutocommit === undefined) {
    throw new Error('Database is not tracked for transactions');
  }
  db.exec('BEGIN');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (!isAutocommit()) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // The original error is the one worth reporting.
      }
    }
    throw error;
  }
}
