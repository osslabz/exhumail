import type { Database } from '@sqlite.org/sqlite-wasm';
import { InvalidSchemaVersionError, SchemaVersionError } from '../errors';
import { LOCATION_FLAG } from './locationFlags';
import { inTransaction } from './transaction';

export const SCHEMA_VERSION = 2;
/** Raise when the indexer stores different rows for the same mailbox bytes; another stored value rebuilds the index. */
export const INDEXER_VERSION = 1;

export type SchemaState = 'current' | 'outdated';

const { known, read, flagged, deleted } = LOCATION_FLAG;

// Deleted when every location is; unread and flagged come from the live locations, or from all when none is live.
function locationAggregateTrigger(
  name: string,
  event: 'INSERT' | 'DELETE',
  row: 'NEW' | 'OLD',
): string {
  return `
CREATE TRIGGER ${name} AFTER ${event} ON message_location BEGIN
  UPDATE message SET (location_count, is_deleted, is_unread, is_flagged) = (
    SELECT count(*),
      coalesce(min((flags & ${deleted}) = ${deleted}), 0),
      coalesce(min(CASE WHEN (flags & ${deleted}) = 0 THEN (flags & ${known | read}) = ${known} END),
        min((flags & ${known | read}) = ${known}), 0),
      coalesce(max(CASE WHEN (flags & ${deleted}) = 0 THEN (flags & ${flagged}) = ${flagged} END),
        max((flags & ${flagged}) = ${flagged}), 0)
    FROM message_location WHERE message_id = ${row}.message_id)
  WHERE id = ${row}.message_id;
END;`;
}

const SCHEMA = `
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE source(id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, format TEXT NOT NULL, size INTEGER NOT NULL,
  mtime INTEGER NOT NULL, folder_path TEXT NOT NULL, folder_path_folded TEXT NOT NULL,
  indexed_complete INTEGER NOT NULL DEFAULT 0);
CREATE TABLE message(id INTEGER PRIMARY KEY AUTOINCREMENT, content_hash TEXT NOT NULL UNIQUE, message_id TEXT, date INTEGER,
  subject TEXT NOT NULL DEFAULT '', from_name TEXT NOT NULL DEFAULT '', from_email TEXT NOT NULL DEFAULT '',
  has_attachment INTEGER NOT NULL DEFAULT 0, size INTEGER NOT NULL, is_deleted INTEGER NOT NULL DEFAULT 0,
  is_unread INTEGER NOT NULL DEFAULT 0, is_flagged INTEGER NOT NULL DEFAULT 0, location_count INTEGER NOT NULL DEFAULT 0,
  sender_sort TEXT, subject_sort TEXT);
CREATE TABLE message_location(id INTEGER PRIMARY KEY, message_id INTEGER NOT NULL, source_id INTEGER NOT NULL,
  byte_offset INTEGER NOT NULL, byte_len INTEGER NOT NULL, flags INTEGER NOT NULL);
CREATE TABLE address(message_id INTEGER NOT NULL, role TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL,
  name_folded TEXT NOT NULL, email_folded TEXT NOT NULL);
CREATE TABLE attachment(message_id INTEGER NOT NULL, filename TEXT, mime TEXT NOT NULL, size INTEGER NOT NULL);
CREATE TABLE index_issue(source_id INTEGER NOT NULL, kind TEXT NOT NULL, byte_offset INTEGER, detail TEXT NOT NULL, location_id INTEGER);
CREATE INDEX address_email_role ON address(email_folded, role);
CREATE INDEX message_date ON message(date);
CREATE INDEX message_message_id ON message(message_id);
CREATE INDEX message_sender_sort ON message(sender_sort);
CREATE INDEX message_subject_sort ON message(subject_sort);
CREATE INDEX message_location_source ON message_location(source_id);
CREATE INDEX message_location_message ON message_location(message_id);
CREATE INDEX address_message ON address(message_id);
CREATE INDEX attachment_message ON attachment(message_id);
CREATE VIRTUAL TABLE fts USING fts5(subject, sender, recipients, body, attachment_names,
  content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 2');
CREATE VIRTUAL TABLE fts_tri USING fts5(subject, sender, recipients,
  content='', contentless_delete=1, tokenize='trigram remove_diacritics 1');
${locationAggregateTrigger('message_location_inserted', 'INSERT', 'NEW')}
${locationAggregateTrigger('message_location_deleted', 'DELETE', 'OLD')}
`;

function metaExists(db: Database): boolean {
  return (
    db.selectValue(
      `SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name = 'meta'`,
    ) !== 0
  );
}

function storedMetaValue(db: Database, key: string): string | undefined {
  return db.selectValue(`SELECT CAST(value AS TEXT) FROM meta WHERE key = ?`, [
    key,
  ]) as string | undefined;
}

function storedVersion(db: Database): number {
  const value = storedMetaValue(db, 'schema_version');
  if (value === undefined) return 0;
  const version = Number(value);
  if (!Number.isInteger(version)) {
    throw new InvalidSchemaVersionError(value);
  }
  return version;
}

/** Creates the schema in an empty database; throws SchemaVersionError for a newer schema. */
export function prepareSchema(db: Database): SchemaState {
  if (!metaExists(db)) {
    inTransaction(db, () => {
      db.exec(SCHEMA);
      db.exec({
        sql: `INSERT INTO meta(key, value) VALUES ('schema_version', ?), ('indexer_version', ?)`,
        bind: [String(SCHEMA_VERSION), String(INDEXER_VERSION)],
      });
    });
    return 'current';
  }
  const found = storedVersion(db);
  if (found > SCHEMA_VERSION) {
    throw new SchemaVersionError(found, SCHEMA_VERSION);
  }
  if (found < SCHEMA_VERSION) return 'outdated';
  if (storedMetaValue(db, 'indexer_version') !== String(INDEXER_VERSION)) {
    return 'outdated';
  }
  return 'current';
}
