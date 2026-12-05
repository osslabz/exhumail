import type { Database, PreparedStatement } from '@sqlite.org/sqlite-wasm';
import type { MailboxFormat } from '../archive/model';
import { foldCase } from '../foldCase';
import { bigramCjkRuns } from '../ftsText';
import type { AddressRole, ParsedMessage } from '../parse/parseMessage';
import type { MessageFlags } from '../readers/types';
import { encodeLocationFlags } from './locationFlags';
import { senderSortKey, subjectSortKey } from './sortKeys';
import { inTransaction } from './transaction';
import type { MailboxFile, IssueKind } from './types';

/** `parsed` is `undefined` for a duplicate of a stored hash and `null` when parsing failed. */
export type ParseOutcome =
  { parsed?: ParsedMessage } | { parsed: null; parseError: string };

export type BatchEntry = {
  offset: number;
  length: number;
  flags: MessageFlags;
  hash: string;
  /** Unix seconds, already checked for plausibility. */
  date: number | null;
} & ParseOutcome;

export interface IssueEntry {
  /** A parse error belongs to its location and comes with its `BatchEntry`. */
  kind: Exclude<IssueKind, 'parse-error'>;
  offset: number | null;
  detail: string;
}

export interface StoredMailbox {
  id: number;
  path: string;
  format: MailboxFormat;
  folderPath: string;
  size: number;
  mtime: number;
  indexedComplete: boolean;
  /** Location rows of the source. */
  locations: number;
  /** Where its last stored message ends; only an unfinished source needs it, so a complete one reports 0. */
  coveredBytes: number;
}

type Binding = (string | number | null)[];

function joinWords(words: readonly string[]): string {
  return words
    .filter((word) => word !== '')
    .join(' ')
    .normalize('NFC');
}

function addressesText(
  parsed: ParsedMessage,
  isIncluded: (role: AddressRole) => boolean,
): string {
  return joinWords(
    parsed.addresses
      .filter(({ role }) => isIncluded(role))
      .flatMap(({ name, email }) => [name, email]),
  );
}

// Every member of a group From, so text search agrees with from:.
function senderText(parsed: ParsedMessage): string {
  return addressesText(parsed, (role) => role === 'from');
}

function recipientsText(parsed: ParsedMessage): string {
  return addressesText(parsed, (role) => role !== 'from');
}

function attachmentNamesText(parsed: ParsedMessage): string {
  return joinWords(
    parsed.attachments.flatMap(({ filename, related }) =>
      filename === null || related ? [] : [filename],
    ),
  );
}

/** All SQL the indexer runs. Statements are prepared once and finalized by `close`. */
export class IndexStore {
  private readonly statements: PreparedStatement[] = [];
  private readonly hasMessageStatement: PreparedStatement;
  private readonly insertSource: PreparedStatement;
  private readonly markCompleteStatement: PreparedStatement;
  private readonly deleteStaleLocations: PreparedStatement;
  private readonly staleParseErrorDetail: PreparedStatement;
  private readonly deleteStaleParseErrorIssues: PreparedStatement;
  private readonly forgetStaleParseError: PreparedStatement;
  private readonly messageIdByHash: PreparedStatement;
  private readonly insertMessage: PreparedStatement;
  private readonly insertAddress: PreparedStatement;
  private readonly insertAttachment: PreparedStatement;
  private readonly insertFts: PreparedStatement;
  private readonly insertFtsTrigram: PreparedStatement;
  private readonly insertLocation: PreparedStatement;
  private readonly insertIssue: PreparedStatement;

  constructor(private readonly db: Database) {
    db.exec(
      `CREATE TEMP TABLE IF NOT EXISTS stale_location(location_id INTEGER PRIMARY KEY);
       CREATE TEMP TABLE IF NOT EXISTS stale_parse_error(issue_rowid INTEGER PRIMARY KEY, message_id INTEGER, detail TEXT NOT NULL);
       CREATE TEMP TABLE IF NOT EXISTS affected(message_id INTEGER PRIMARY KEY)`,
    );
    const prepare = (sql: string) => {
      const statement = db.prepare(sql);
      this.statements.push(statement);
      return statement;
    };
    this.hasMessageStatement = prepare(
      `SELECT 1 FROM message WHERE content_hash = ?`,
    );
    this.insertSource = prepare(
      `INSERT INTO source(path, format, size, mtime, folder_path, folder_path_folded) VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
    );
    this.markCompleteStatement = prepare(
      `UPDATE source SET indexed_complete = 1 WHERE id = ?`,
    );
    // Measured: `id IN (SELECT location_id ...)` here made each delete slower the more stale locations the mailbox had.
    this.deleteStaleLocations = prepare(
      `DELETE FROM message_location WHERE message_id = ? AND EXISTS (SELECT 1 FROM temp.stale_location WHERE location_id = message_location.id)`,
    );
    this.staleParseErrorDetail = prepare(
      `SELECT detail FROM temp.stale_parse_error WHERE message_id = ? LIMIT 1`,
    );
    this.deleteStaleParseErrorIssues = prepare(
      `DELETE FROM index_issue WHERE rowid IN (SELECT issue_rowid FROM temp.stale_parse_error WHERE message_id = ?)`,
    );
    this.forgetStaleParseError = prepare(
      `DELETE FROM temp.stale_parse_error WHERE message_id = ?`,
    );
    this.messageIdByHash = prepare(
      `SELECT id FROM message WHERE content_hash = ?`,
    );
    this.insertMessage = prepare(
      `INSERT INTO message(content_hash, message_id, date, subject, from_name, from_email, has_attachment, size,
         sender_sort, subject_sort)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    );
    this.insertAddress = prepare(
      `INSERT INTO address(message_id, role, name, email, name_folded, email_folded) VALUES (?, ?, ?, ?, ?, ?)`,
    );
    this.insertAttachment = prepare(
      `INSERT INTO attachment(message_id, filename, mime, size) VALUES (?, ?, ?, ?)`,
    );
    this.insertFts = prepare(
      `INSERT INTO fts(rowid, subject, sender, recipients, body, attachment_names) VALUES (?, ?, ?, ?, ?, ?)`,
    );
    this.insertFtsTrigram = prepare(
      `INSERT INTO fts_tri(rowid, subject, sender, recipients) VALUES (?, ?, ?, ?)`,
    );
    this.insertLocation = prepare(
      `INSERT INTO message_location(message_id, source_id, byte_offset, byte_len, flags) VALUES (?, ?, ?, ?, ?) RETURNING id`,
    );
    this.insertIssue = prepare(
      `INSERT INTO index_issue(source_id, kind, byte_offset, detail, location_id) VALUES (?, ?, ?, ?, ?)`,
    );
  }

  hasMessage(hash: string): boolean {
    return this.first(this.hasMessageStatement, [hash]) !== undefined;
  }

  listSources(): StoredMailbox[] {
    return this.db
      .selectObjects(
        `SELECT id, path, format, folder_path, size, mtime, indexed_complete,
           (SELECT count(*) FROM message_location l WHERE l.source_id = source.id) AS locations,
           CASE WHEN indexed_complete = 0 THEN
             (SELECT coalesce(max(l.byte_offset + l.byte_len), 0) FROM message_location l WHERE l.source_id = source.id)
           ELSE 0 END AS covered_bytes
         FROM source ORDER BY path`,
      )
      .map((row) => ({
        id: row.id as number,
        path: row.path as string,
        format: row.format as MailboxFormat,
        folderPath: row.folder_path as string,
        size: row.size as number,
        mtime: row.mtime as number,
        indexedComplete: row.indexed_complete === 1,
        locations: row.locations as number,
        coveredBytes: row.covered_bytes as number,
      }));
  }

  /** Returns the source id; an existing source's locations and parse errors stay as the stale set until read again. */
  prepareSource(source: MailboxFile, existing?: StoredMailbox): number {
    this.db.exec(
      `DELETE FROM temp.stale_location; DELETE FROM temp.stale_parse_error`,
    );
    if (existing === undefined) {
      return this.first(this.insertSource, [
        source.path,
        source.format,
        source.size,
        source.lastModified,
        source.folderPath,
        foldCase(source.folderPath),
      ]) as number;
    }
    inTransaction(this.db, () => {
      this.db.exec({
        sql: `INSERT INTO temp.stale_location SELECT id FROM message_location WHERE source_id = ?`,
        bind: [existing.id],
      });
      this.db.exec({
        sql: `INSERT INTO temp.stale_parse_error
              SELECT i.rowid, (SELECT l.message_id FROM message_location l WHERE l.id = i.location_id), i.detail
              FROM index_issue i WHERE i.source_id = ? AND i.kind = 'parse-error'`,
        bind: [existing.id],
      });
      this.db.exec({
        sql: `UPDATE source SET format = ?, size = ?, mtime = ?, folder_path = ?, folder_path_folded = ?, indexed_complete = 0 WHERE id = ?`,
        bind: [
          source.format,
          source.size,
          source.lastModified,
          source.folderPath,
          foldCase(source.folderPath),
          existing.id,
        ],
      });
      this.db.exec({
        sql: `DELETE FROM index_issue WHERE source_id = ? AND kind != 'parse-error'`,
        bind: [existing.id],
      });
    });
    return existing.id;
  }

  removeSource(sourceId: number): void {
    inTransaction(this.db, () => {
      this.clearLocations(
        `SELECT id FROM message_location WHERE source_id = ?`,
        [sourceId],
      );
      this.db.exec({
        sql: `DELETE FROM index_issue WHERE source_id = ?`,
        bind: [sourceId],
      });
      this.db.exec({
        sql: `DELETE FROM source WHERE id = ?`,
        bind: [sourceId],
      });
    });
  }

  /** One transaction. A message read again loses its stale locations here, so it never has to leave the index. */
  writeBatch(
    sourceId: number,
    entries: readonly BatchEntry[],
    issues: readonly IssueEntry[],
  ): void {
    inTransaction(this.db, () => {
      for (const entry of entries) {
        const messageId =
          (this.first(this.messageIdByHash, [entry.hash]) as
            number | undefined) ?? this.addMessage(entry);
        const locationId = this.first(this.insertLocation, [
          messageId,
          sourceId,
          entry.offset,
          entry.length,
          encodeLocationFlags(entry.flags),
        ]) as number;
        if (entry.parsed === null) {
          this.run(this.insertIssue, [
            sourceId,
            'parse-error',
            entry.offset,
            entry.parseError,
            locationId,
          ]);
        }
        if (entry.parsed === undefined) {
          this.moveParseError({
            sourceId,
            messageId,
            offset: entry.offset,
            locationId,
          });
        }
        this.run(this.deleteStaleLocations, [messageId]);
      }
      for (const issue of issues) {
        this.run(this.insertIssue, [
          sourceId,
          issue.kind,
          issue.offset,
          issue.detail,
          null,
        ]);
      }
    });
  }

  deleteIssues(sourceId: number, kind: IssueKind): void {
    this.db.exec({
      sql: `DELETE FROM index_issue WHERE source_id = ? AND kind = ?`,
      bind: [sourceId, kind],
    });
  }

  /** Clears what the read did not reach again, then marks the source complete. */
  completeSource(sourceId: number): void {
    inTransaction(this.db, () => {
      this.clearLocations(`SELECT location_id FROM temp.stale_location`, []);
      this.rehomeStaleParseErrors();
      this.db.exec(
        `DELETE FROM index_issue WHERE rowid IN (SELECT issue_rowid FROM temp.stale_parse_error)`,
      );
      this.run(this.markCompleteStatement, [sourceId]);
    });
  }

  close(): void {
    for (const statement of this.statements) statement.finalize();
  }

  // Message ids can be reused, so the FTS rows go in the same transaction as their message.
  private clearLocations(locationIdsSql: string, bind: Binding): void {
    const { db } = this;
    db.exec(`DELETE FROM temp.affected`);
    db.exec({
      sql: `INSERT INTO temp.affected SELECT DISTINCT message_id FROM message_location WHERE id IN (${locationIdsSql})`,
      bind,
    });
    db.exec({
      sql: `DELETE FROM message_location WHERE id IN (${locationIdsSql})`,
      bind,
    });
    const orphans = `SELECT id FROM message WHERE location_count = 0 AND id IN (SELECT message_id FROM temp.affected)`;
    db.exec(`DELETE FROM fts WHERE rowid IN (${orphans})`);
    db.exec(`DELETE FROM fts_tri WHERE rowid IN (${orphans})`);
    db.exec(`DELETE FROM address WHERE message_id IN (${orphans})`);
    db.exec(`DELETE FROM attachment WHERE message_id IN (${orphans})`);
    db.exec(`DELETE FROM message WHERE id IN (${orphans})`);
    db.exec(`DELETE FROM temp.affected`);
  }

  // Matches a fresh index: the issue moves to the message's first offset in the first source by path.
  private rehomeStaleParseErrors(): void {
    this.db.exec(
      `INSERT INTO index_issue(source_id, kind, byte_offset, detail, location_id)
       SELECT source_id, 'parse-error', byte_offset, detail, location_id FROM (
         SELECT l.source_id, l.byte_offset, e.detail, l.id AS location_id,
           row_number() OVER (PARTITION BY e.message_id ORDER BY s.path, l.byte_offset, e.issue_rowid) AS position
         FROM temp.stale_parse_error e
         JOIN message_location l ON l.message_id = e.message_id
         JOIN source s ON s.id = l.source_id)
       WHERE position = 1`,
    );
  }

  // A stored message that failed to parse is not parsed again, so its issue moves to its new offset.
  private moveParseError({
    sourceId,
    messageId,
    offset,
    locationId,
  }: {
    sourceId: number;
    messageId: number;
    offset: number;
    locationId: number;
  }): void {
    const detail = this.first(this.staleParseErrorDetail, [messageId]) as
      string | undefined;
    if (detail === undefined) return;
    this.run(this.deleteStaleParseErrorIssues, [messageId]);
    this.run(this.forgetStaleParseError, [messageId]);
    this.run(this.insertIssue, [
      sourceId,
      'parse-error',
      offset,
      detail,
      locationId,
    ]);
  }

  private addMessage(entry: BatchEntry): number {
    const { parsed } = entry;
    const subject = parsed?.subject ?? '';
    const fromName = parsed?.from?.name ?? '';
    const fromEmail = parsed?.from?.email ?? '';
    const messageId = this.first(this.insertMessage, [
      entry.hash,
      parsed?.messageId ?? null,
      entry.date,
      subject,
      fromName,
      fromEmail,
      parsed?.hasAttachment ? 1 : 0,
      entry.length,
      senderSortKey(fromName, fromEmail),
      subjectSortKey(subject),
    ]) as number;
    if (parsed) this.addParsedRows(messageId, parsed);
    return messageId;
  }

  private addParsedRows(messageId: number, parsed: ParsedMessage): void {
    for (const { role, name, email } of parsed.addresses) {
      this.run(this.insertAddress, [
        messageId,
        role,
        name.normalize('NFC'),
        email.normalize('NFC'),
        foldCase(name),
        foldCase(email),
      ]);
    }
    for (const { filename, mimeType, size } of parsed.attachments) {
      this.run(this.insertAttachment, [messageId, filename, mimeType, size]);
    }
    // Queries are NFC, so LIKE and the FTS tokenizers need NFC text; macOS mail is often NFD.
    const subject = parsed.subject.normalize('NFC');
    const sender = senderText(parsed);
    const recipients = recipientsText(parsed);
    // unicode61 keeps a CJK run as one token, so the word index stores its bigrams.
    const wordColumns = [
      subject,
      sender,
      recipients,
      parsed.bodyText.normalize('NFC'),
      attachmentNamesText(parsed),
    ].map(bigramCjkRuns);
    this.run(this.insertFts, [messageId, ...wordColumns]);
    this.run(this.insertFtsTrigram, [messageId, subject, sender, recipients]);
  }

  private run(statement: PreparedStatement, bind: Binding): void {
    try {
      statement.bind(bind).step();
    } finally {
      statement.reset(true);
    }
  }

  private first(statement: PreparedStatement, bind: Binding): unknown {
    try {
      statement.bind(bind);
      return statement.step() ? statement.get(0) : undefined;
    } finally {
      statement.reset(true);
    }
  }
}
