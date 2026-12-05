import type { Database } from '@sqlite.org/sqlite-wasm';
import { ExhumailError } from '../core/errors';

export interface FtsSelfTestResult {
  sqliteVersion: string;
  unicode61: boolean;
  trigram: boolean;
  bm25Ordered: boolean;
  contentlessDelete: boolean;
}

const TABLE_PREFIX = 'exhumail_selftest_';

// Temp schema keeps the checks out of a persistent file; bare names resolve to it first.
function withTable(
  db: Database,
  name: string,
  createSql: string,
  check: (table: string) => boolean,
): boolean {
  const table = `${TABLE_PREFIX}${name}`;
  try {
    db.exec(createSql.replace('$table', `temp.${table}`));
    return check(table);
  } catch {
    return false;
  } finally {
    try {
      db.exec(`DROP TABLE IF EXISTS temp.${table}`);
    } catch {
      // Cleanup must not mask the check result.
    }
  }
}

function checkUnicode61(db: Database): boolean {
  return withTable(
    db,
    'unicode61',
    `CREATE VIRTUAL TABLE $table USING fts5(body, tokenize='unicode61 remove_diacritics 2')`,
    (table) => {
      db.exec(`INSERT INTO ${table}(body) VALUES ('Müller')`);
      return (
        db.selectValue(
          `SELECT count(*) FROM ${table} WHERE ${table} MATCH 'muller'`,
        ) === 1
      );
    },
  );
}

function checkTrigram(db: Database): boolean {
  return withTable(
    db,
    'trigram',
    `CREATE VIRTUAL TABLE $table USING fts5(body, tokenize='trigram')`,
    (table) => {
      db.exec(`INSERT INTO ${table}(body) VALUES ('Stromrechnung')`);
      return (
        db.selectValue(
          `SELECT count(*) FROM ${table} WHERE ${table} MATCH 'rechnung'`,
        ) === 1
      );
    },
  );
}

function checkBm25Ordered(db: Database): boolean {
  return withTable(
    db,
    'bm25',
    `CREATE VIRTUAL TABLE $table USING fts5(body)`,
    (table) => {
      db.exec(`INSERT INTO ${table}(rowid, body) VALUES
      (1, 'invoice and some other filler words here'),
      (2, 'invoice invoice invoice')`);
      return (
        db.selectValue(
          `SELECT rowid FROM ${table} WHERE ${table} MATCH 'invoice' ORDER BY bm25(${table})`,
        ) === 2
      );
    },
  );
}

function checkContentlessDelete(db: Database): boolean {
  return withTable(
    db,
    'contentless',
    `CREATE VIRTUAL TABLE $table USING fts5(body, content='', contentless_delete=1)`,
    (table) => {
      db.exec(`INSERT INTO ${table}(rowid, body) VALUES (1, 'hello')`);
      db.exec(`DELETE FROM ${table} WHERE rowid = 1`);
      return (
        db.selectValue(
          `SELECT count(*) FROM ${table} WHERE ${table} MATCH 'hello'`,
        ) === 0
      );
    },
  );
}

export function runFtsSelfTest(
  db: Database,
  sqliteVersion: string,
): FtsSelfTestResult {
  try {
    db.exec('SELECT 1');
  } catch (cause) {
    throw new ExhumailError('Database is unusable for the FTS self-test', {
      cause,
    });
  }
  return {
    sqliteVersion,
    unicode61: checkUnicode61(db),
    trigram: checkTrigram(db),
    bm25Ordered: checkBm25Ordered(db),
    contentlessDelete: checkContentlessDelete(db),
  };
}
