import type { Database } from '@sqlite.org/sqlite-wasm';
import type { MailboxFormat } from '../archive/model';
import { LOCATION_FLAG, memberLocationCondition } from '../index/locationFlags';

export interface StoredLocation {
  /** The `message_location` row, unique per copy even inside one mailbox. */
  id: number;
  path: string;
  format: MailboxFormat;
  folderPath: string;
  offset: number;
  length: number;
  flags: number;
  /** True when the message is listed in this location's folder. */
  listed: boolean;
}

export interface StoredMessageLocations {
  contentHash: string;
  /** The indexed date, which falls back to the mbox separator or tbb record time when the headers have none. */
  date: number | null;
  /** Copies without the deleted bit first, then by location id. */
  locations: StoredLocation[];
}

export function readMessageLocations(
  db: Database,
  messageId: number,
): StoredMessageLocations | undefined {
  const message = db.selectObject(
    `SELECT content_hash, date FROM message WHERE id = ?`,
    [messageId],
  );
  if (message === undefined) return undefined;
  const locations = db
    .selectObjects(
      `SELECT l.id, s.path, s.format, s.folder_path, l.byte_offset, l.byte_len, l.flags,
        ${memberLocationCondition('l', 'm')} AS listed
      FROM message_location l JOIN source s ON s.id = l.source_id
      JOIN message m ON m.id = l.message_id
      WHERE l.message_id = ?
      ORDER BY (l.flags & ${LOCATION_FLAG.deleted}) = ${LOCATION_FLAG.deleted}, l.id`,
      [messageId],
    )
    .map((row): StoredLocation => ({
      id: row.id as number,
      path: row.path as string,
      format: row.format as MailboxFormat,
      folderPath: row.folder_path as string,
      offset: row.byte_offset as number,
      length: row.byte_len as number,
      flags: row.flags as number,
      listed: row.listed === 1,
    }));
  return {
    contentHash: message.content_hash as string,
    date: message.date as number | null,
    locations,
  };
}
