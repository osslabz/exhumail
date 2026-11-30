import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  InvalidSchemaVersionError,
  SchemaVersionError,
} from '../../../../src/core/errors';
import { SCHEMA_VERSION, migrate } from '../../../../src/core/index/schema';
import { trackTransactions } from '../../../../src/core/index/transaction';
import { initSqliteModule } from '../../../../src/core/search/sqliteModule';

describe('migrate', () => {
  let sqlite3: Sqlite3Static;
  let db: Database;
  const output = vi.fn();

  beforeAll(async () => {
    sqlite3 = await initSqliteModule({ print: output, printErr: output });
  });

  beforeEach(() => {
    db = new sqlite3.oo1.DB(':memory:');
    trackTransactions(sqlite3, db);
  });

  afterEach(() => {
    db.close();
  });

  const insertMessage = () =>
    db.exec(`INSERT INTO message(id, content_hash, size) VALUES (1, 'h1', 10)`);
  const insertLocation = (flags: number) =>
    db.exec({
      sql: `INSERT INTO message_location(message_id, source_id, byte_offset, byte_len, flags)
            VALUES (1, 1, 0, 10, ?)`,
      bind: [flags],
    });
  const aggregates = () =>
    db.selectObject(
      `SELECT location_count, is_deleted, is_unread, is_flagged FROM message WHERE id = 1`,
    );
  const matchCount = (table: string, query: string) =>
    db.selectValue(`SELECT count(*) FROM ${table} WHERE ${table} MATCH ?`, [
      query,
    ]);

  it('creates the schema on an empty database', () => {
    migrate(db);

    expect(
      db.selectValue(`SELECT value FROM meta WHERE key = 'schema_version'`),
    ).toBe(String(SCHEMA_VERSION));
    db.exec(`
      INSERT INTO source(id, path, format, size, mtime, folder_path) VALUES (1, 'a', 'mbox', 1, 1, '');
      INSERT INTO message(id, content_hash, size) VALUES (1, 'h', 1);
      INSERT INTO message_location(message_id, source_id, byte_offset, byte_len, flags) VALUES (1, 1, 0, 1, 0);
      INSERT INTO address(message_id, role, name, email, name_folded, email_folded) VALUES (1, 'from', 'A', 'a@example.com', 'a', 'a@example.com');
      INSERT INTO attachment(message_id, filename, mime, size) VALUES (1, NULL, 'text/plain', 1);
      INSERT INTO index_issue(source_id, kind, byte_offset, detail) VALUES (1, 'k', NULL, 'd');
      INSERT INTO fts(rowid, subject, sender, recipients, body, attachment_names) VALUES (1, 'sub', 'snd', 'rcp', 'bod', 'att');
      INSERT INTO fts_tri(rowid, subject, sender, recipients) VALUES (1, 'sub', 'snd', 'rcp');
    `);
    const indexes = db.selectValues(
      `SELECT name FROM sqlite_schema WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
    );
    expect(indexes).toEqual([
      'address_email_role',
      'address_message',
      'attachment_message',
      'message_date',
      'message_location_message',
      'message_location_source',
      'message_message_id',
    ]);
    expect(matchCount('fts', 'bod')).toBe(1);
    expect(matchCount('fts_tri', '"sub"')).toBe(1);
  });

  it('is a no-op at the current version', () => {
    migrate(db);
    insertMessage();
    migrate(db);

    expect(db.selectValue(`SELECT count(*) FROM message`)).toBe(1);
  });

  it('refuses a newer schema', () => {
    db.exec(`CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
             INSERT INTO meta VALUES ('schema_version', '2')`);

    let failure: unknown;
    try {
      migrate(db);
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(SchemaVersionError);
    expect(failure).toMatchObject({
      found: 2,
      supported: 1,
      message: 'Index schema version 2 is newer than the supported version 1',
    });
  });

  it('refuses a non-numeric stored version', () => {
    db.exec(`CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
             INSERT INTO meta VALUES ('schema_version', 'abc')`);

    expect(() => migrate(db)).toThrow(InvalidSchemaVersionError);
    expect(() => migrate(db)).toThrow(
      'Index schema version "abc" is not a number',
    );
  });

  it('keeps location aggregates current', () => {
    migrate(db);
    insertMessage();

    insertLocation(17);
    insertLocation(1);
    expect(aggregates()).toEqual({
      location_count: 2,
      is_deleted: 0,
      is_unread: 1,
      is_flagged: 0,
    });

    db.exec(`DELETE FROM message_location WHERE flags = 1`);
    expect(aggregates()).toMatchObject({ location_count: 1, is_deleted: 1 });

    insertLocation(0);
    expect(aggregates()).toMatchObject({ is_unread: 0 });

    insertLocation(9);
    expect(aggregates()).toMatchObject({ is_flagged: 1 });

    db.exec(`DELETE FROM message_location`);
    expect(aggregates()).toMatchObject({ location_count: 0 });
  });

  it('derives is_unread only from known, unread locations', () => {
    migrate(db);
    insertMessage();

    insertLocation(3);
    expect(aggregates()).toMatchObject({ is_unread: 0 });
  });

  it('clears is_flagged and is_deleted when the causing location goes', () => {
    migrate(db);
    insertMessage();
    insertLocation(9);
    insertLocation(17);
    expect(aggregates()).toMatchObject({ is_flagged: 1, is_deleted: 0 });

    db.exec(`DELETE FROM message_location WHERE flags = 9`);
    expect(aggregates()).toMatchObject({ is_flagged: 0, is_deleted: 1 });

    insertLocation(1);
    expect(aggregates()).toMatchObject({ is_deleted: 0 });
  });

  it('keeps aggregates of different messages apart', () => {
    migrate(db);
    insertMessage();
    db.exec(`INSERT INTO message(id, content_hash, size) VALUES (2, 'h2', 10)`);
    insertLocation(8);
    db.exec(
      `INSERT INTO message_location(message_id, source_id, byte_offset, byte_len, flags) VALUES (2, 1, 20, 10, 17)`,
    );

    expect(aggregates()).toEqual({
      location_count: 1,
      is_deleted: 0,
      is_unread: 0,
      is_flagged: 1,
    });
    expect(
      db.selectObject(
        `SELECT location_count, is_deleted, is_unread, is_flagged FROM message WHERE id = 2`,
      ),
    ).toEqual({
      location_count: 1,
      is_deleted: 1,
      is_unread: 1,
      is_flagged: 0,
    });
  });

  it('folds diacritics in fts and fts_tri', () => {
    migrate(db);
    db.exec(`
      INSERT INTO fts(rowid, sender) VALUES (1, 'Jürgen Müller');
      INSERT INTO fts_tri(rowid, subject) VALUES (1, 'Stromrechnung März');
    `);

    expect(matchCount('fts', '"muller"')).toBe(1);
    expect(matchCount('fts_tri', '"rechnung"')).toBe(1);
    expect(matchCount('fts_tri', '"marz"')).toBe(1);
  });

  it('finds an ASCII query for an umlaut word in fts_tri', () => {
    migrate(db);
    db.exec(
      `INSERT INTO fts_tri(rowid, subject) VALUES (1, 'Grüße über Köln')`,
    );

    expect(matchCount('fts_tri', '"uber"')).toBe(1);
  });

  it('deletes rows from contentless fts tables', () => {
    migrate(db);
    db.exec(`
      INSERT INTO fts(rowid, subject) VALUES (5, 'hello');
      INSERT INTO fts_tri(rowid, subject) VALUES (5, 'hello');
      DELETE FROM fts WHERE rowid = 5;
      DELETE FROM fts_tri WHERE rowid = 5;
    `);

    expect(matchCount('fts', 'hello')).toBe(0);
    expect(matchCount('fts_tri', '"hello"')).toBe(0);
  });
});
