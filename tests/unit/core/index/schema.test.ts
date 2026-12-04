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
import {
  INDEXER_VERSION,
  SCHEMA_VERSION,
  prepareSchema,
} from '../../../../src/core/index/schema';
import { trackTransactions } from '../../../../src/core/index/transaction';
import { initSqliteModule } from '../../../../src/core/search/sqliteModule';
import { storeMeta } from '../../helpers/indexTestDb';

describe('prepareSchema', () => {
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
    expect(prepareSchema(db)).toBe('current');

    expect(db.selectArrays(`SELECT key, value FROM meta ORDER BY key`)).toEqual(
      [
        ['indexer_version', String(INDEXER_VERSION)],
        ['schema_version', String(SCHEMA_VERSION)],
      ],
    );
    db.exec(`
      INSERT INTO source(id, path, format, size, mtime, folder_path, folder_path_folded) VALUES (1, 'a', 'mbox', 1, 1, '', '');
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
      'message_sender_sort',
      'message_subject_sort',
    ]);
    expect(matchCount('fts', 'bod')).toBe(1);
    expect(matchCount('fts_tri', '"sub"')).toBe(1);
  });

  it('is a no-op at the current version', () => {
    prepareSchema(db);
    insertMessage();

    expect(prepareSchema(db)).toBe('current');
    expect(db.selectValue(`SELECT count(*) FROM message`)).toBe(1);
  });

  it('refuses a newer schema', () => {
    storeMeta(db, { schema_version: String(SCHEMA_VERSION + 1) });

    let failure: unknown;
    try {
      prepareSchema(db);
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(SchemaVersionError);
    expect(failure).toMatchObject({
      found: 3,
      supported: 2,
      message: 'Index schema version 3 is newer than the supported version 2',
    });
  });

  it('reports an older schema as outdated and leaves it alone', () => {
    storeMeta(db, { schema_version: '1' });
    db.exec(`CREATE TABLE message(id INTEGER PRIMARY KEY);
             INSERT INTO message VALUES (7);`);

    expect(prepareSchema(db)).toBe('outdated');
    expect(db.selectValue(`SELECT id FROM message`)).toBe(7);
  });

  it('reports a meta table without a schema version as outdated', () => {
    storeMeta(db, { indexer_version: String(INDEXER_VERSION) });

    expect(prepareSchema(db)).toBe('outdated');
  });

  it.each([
    { stored: String(INDEXER_VERSION - 1) },
    { stored: String(INDEXER_VERSION + 1) },
    { stored: null },
  ])('reports indexer version $stored as outdated', ({ stored }) => {
    storeMeta(db, {
      schema_version: String(SCHEMA_VERSION),
      ...(stored === null ? {} : { indexer_version: stored }),
    });

    expect(prepareSchema(db)).toBe('outdated');
  });

  it('refuses a non-numeric stored version', () => {
    storeMeta(db, { schema_version: 'abc' });

    expect(() => prepareSchema(db)).toThrow(InvalidSchemaVersionError);
    expect(() => prepareSchema(db)).toThrow(
      'Index schema version "abc" is not a number',
    );
  });

  it('keeps location aggregates current', () => {
    prepareSchema(db);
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
    prepareSchema(db);
    insertMessage();

    insertLocation(3);
    expect(aggregates()).toMatchObject({ is_unread: 0 });
  });

  it('clears is_flagged and is_deleted when the causing location goes', () => {
    prepareSchema(db);
    insertMessage();
    insertLocation(9);
    insertLocation(17);
    expect(aggregates()).toMatchObject({ is_flagged: 1, is_deleted: 0 });

    db.exec(`DELETE FROM message_location WHERE flags = 9`);
    expect(aggregates()).toMatchObject({ is_flagged: 0, is_deleted: 1 });

    insertLocation(1);
    expect(aggregates()).toMatchObject({ is_deleted: 0 });
  });

  it('reads unread and flagged from the live locations when one exists', () => {
    prepareSchema(db);
    insertMessage();
    insertLocation(1); // known, unread, live
    insertLocation(27); // known, read, flagged, deleted
    expect(aggregates()).toEqual({
      location_count: 2,
      is_deleted: 0,
      is_unread: 1,
      is_flagged: 0,
    });

    db.exec(`DELETE FROM message_location WHERE flags = 1`);
    expect(aggregates()).toEqual({
      location_count: 1,
      is_deleted: 1,
      is_unread: 0,
      is_flagged: 1,
    });
  });

  it('keeps aggregates of different messages apart', () => {
    prepareSchema(db);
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
    prepareSchema(db);
    db.exec(`
      INSERT INTO fts(rowid, sender) VALUES (1, 'Jürgen Müller');
      INSERT INTO fts_tri(rowid, subject) VALUES (1, 'Stromrechnung März');
    `);

    expect(matchCount('fts', '"muller"')).toBe(1);
    expect(matchCount('fts_tri', '"rechnung"')).toBe(1);
    expect(matchCount('fts_tri', '"marz"')).toBe(1);
  });

  it('finds an ASCII query for an umlaut word in fts_tri', () => {
    prepareSchema(db);
    db.exec(
      `INSERT INTO fts_tri(rowid, subject) VALUES (1, 'Grüße über Köln')`,
    );

    expect(matchCount('fts_tri', '"uber"')).toBe(1);
  });

  it('deletes rows from contentless fts tables', () => {
    prepareSchema(db);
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
