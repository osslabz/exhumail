import { describe, expect, it } from 'vitest';
import { prepareBenchSchema } from '../../../../scripts/bench/benchSchema';
import { SCHEMA_VERSION } from '../../../../src/core/index/schema';
import { trackTransactions } from '../../../../src/core/index/transaction';
import { initTestSqlite } from '../../helpers/indexTestDb';

describe('prepareBenchSchema', () => {
  it('creates the schema in an empty database', async () => {
    const sqlite3 = await initTestSqlite();
    const db = new sqlite3.oo1.DB(':memory:');
    trackTransactions(sqlite3, db);
    try {
      prepareBenchSchema(db);
      expect(
        db.selectValue(`SELECT value FROM meta WHERE key = 'schema_version'`),
      ).toBe(String(SCHEMA_VERSION));
    } finally {
      db.close();
    }
  });

  it('fails on an outdated index', async () => {
    const db = new (await initTestSqlite()).oo1.DB(':memory:');
    try {
      db.exec(
        `CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES ('schema_version', '1')`,
      );
      expect(() => prepareBenchSchema(db)).toThrow(
        'The bench database holds an outdated index',
      );
    } finally {
      db.close();
    }
  });
});
