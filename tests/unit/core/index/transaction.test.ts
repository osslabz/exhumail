import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  inTransaction,
  trackTransactions,
} from '../../../../src/core/index/transaction';
import { initSqliteModule } from '../../../../src/core/search/sqliteModule';

const silent = () => undefined;

describe('inTransaction', () => {
  let sqlite3: Sqlite3Static;
  let db: Database;
  let warnings: string[];
  let warn: Sqlite3Static['config']['warn'];

  beforeAll(async () => {
    sqlite3 = await initSqliteModule({ print: silent, printErr: silent });
  });

  beforeEach(() => {
    db = new sqlite3.oo1.DB(':memory:');
    db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT NOT NULL)');
    trackTransactions(sqlite3, db);
    warnings = [];
    warn = sqlite3.config.warn;
    sqlite3.config.warn = (...args: unknown[]) => warnings.push(args.join(' '));
  });

  afterEach(() => {
    sqlite3.config.warn = warn;
    db.close();
  });

  const count = () => db.selectValue('SELECT count(*) FROM t');

  it('commits what the work wrote and returns its result', () => {
    const result = inTransaction(db, () => {
      db.exec(`INSERT INTO t(v) VALUES ('a')`);
      return 42;
    });

    expect(result).toBe(42);
    expect(count()).toBe(1);
  });

  it('rolls back and rethrows when the work fails inside the transaction', () => {
    expect(() =>
      inTransaction(db, () => {
        db.exec(`INSERT INTO t(v) VALUES ('a')`);
        throw new Error('boom');
      }),
    ).toThrow('boom');

    expect(count()).toBe(0);
  });

  it('rolls back after a failed statement SQLite did not roll back itself', () => {
    expect(() =>
      inTransaction(db, () => {
        db.exec(`INSERT INTO t(v) VALUES ('a')`);
        db.exec(`INSERT INTO t(v) VALUES (NULL)`);
      }),
    ).toThrow(/NOT NULL/);

    expect(count()).toBe(0);
  });

  it('keeps the original error when SQLite rolled the transaction back itself', () => {
    const pages = db.selectValue('PRAGMA page_count') as number;
    db.exec(`PRAGMA max_page_count = ${pages}`);

    let failure: (Error & { resultCode: number }) | undefined;
    try {
      inTransaction(db, () => {
        for (let i = 0; i < 100; i++) {
          db.exec({
            sql: `INSERT INTO t(v) VALUES (?)`,
            bind: ['x'.repeat(2000)],
          });
        }
      });
    } catch (error) {
      failure = error as Error & { resultCode: number };
    }

    expect(failure?.message).toContain('SQLITE_FULL');
    expect(failure?.resultCode).toBe(sqlite3.capi.SQLITE_FULL);
    expect(warnings.join('\n')).not.toContain('ROLLBACK');
    expect(count()).toBe(0);
  });

  it('refuses a database that is not tracked', () => {
    const other = new sqlite3.oo1.DB(':memory:');
    try {
      expect(() => inTransaction(other, () => undefined)).toThrow(
        'Database is not tracked for transactions',
      );
    } finally {
      other.close();
    }
  });
});
