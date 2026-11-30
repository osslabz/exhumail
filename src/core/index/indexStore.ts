import type { Database, PreparedStatement } from '@sqlite.org/sqlite-wasm';
import type { ParsedMessage } from '../parse/parseMessage';
import type { MessageFlags } from '../readers/types';
import { encodeLocationFlags } from './locationFlags';
import type { IndexSource, IssueKind } from './types';

export interface BatchEntry {
  offset: number;
  length: number;
  flags: MessageFlags;
  hash: string;
  /** Unix seconds, already checked for plausibility. */
  date: number | null;
  /** `undefined`: duplicate of a stored hash; `null`: parsing failed. */
  parsed?: ParsedMessage | null;
}

export interface IssueEntry {
  kind: IssueKind;
  offset: number | null;
  detail: string;
}

export interface StoredSource {
  id: number;
  path: string;
  size: number;
  mtime: number;
  indexedComplete: boolean;
}

type Binding = (string | number | null)[];

function joinWords(words: readonly string[]): string {
  return words
    .filter((word) => word !== '')
    .join(' ')
    .normalize('NFC');
}

function senderText(parsed: ParsedMessage): string {
  return joinWords([parsed.from?.name ?? '', parsed.from?.email ?? '']);
}

function recipientsText(parsed: ParsedMessage): string {
  return joinWords(
    parsed.addresses
      .filter(({ role }) => role !== 'from')
      .flatMap(({ name, email }) => [name, email]),
  );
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
  private readonly messageIdByHash: PreparedStatement;
  private readonly insertMessage: PreparedStatement;
  private readonly insertAddress: PreparedStatement;
  private readonly insertAttachment: PreparedStatement;
  private readonly insertFts: PreparedStatement;
  private readonly insertFtsTrigram: PreparedStatement;
  private readonly insertLocation: PreparedStatement;
  private readonly insertIssue: PreparedStatement;

  constructor(private readonly db: Database) {
    const prepare = (sql: string) => {
      const statement = db.prepare(sql);
      this.statements.push(statement);
      return statement;
    };
    this.hasMessageStatement = prepare(
      `SELECT 1 FROM message WHERE content_hash = ?`,
    );
    this.insertSource = prepare(
      `INSERT INTO source(path, format, size, mtime, folder_path) VALUES (?, ?, ?, ?, ?) RETURNING id`,
    );
    this.markCompleteStatement = prepare(
      `UPDATE source SET indexed_complete = 1 WHERE id = ?`,
    );
    this.messageIdByHash = prepare(
      `SELECT id FROM message WHERE content_hash = ?`,
    );
    this.insertMessage = prepare(
      `INSERT INTO message(content_hash, message_id, date, subject, from_name, from_email, has_attachment, size)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    );
    this.insertAddress = prepare(
      `INSERT INTO address(message_id, role, name, email) VALUES (?, ?, ?, ?)`,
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
      `INSERT INTO message_location(message_id, source_id, byte_offset, byte_len, flags) VALUES (?, ?, ?, ?, ?)`,
    );
    this.insertIssue = prepare(
      `INSERT INTO index_issue(source_id, kind, byte_offset, detail) VALUES (?, ?, ?, ?)`,
    );
  }

  hasMessage(hash: string): boolean {
    return this.first(this.hasMessageStatement, [hash]) !== undefined;
  }

  listSources(): StoredSource[] {
    return this.db
      .selectObjects(
        `SELECT id, path, size, mtime, indexed_complete FROM source ORDER BY path`,
      )
      .map((row) => ({
        id: row.id as number,
        path: row.path as string,
        size: row.size as number,
        mtime: row.mtime as number,
        indexedComplete: row.indexed_complete === 1,
      }));
  }

  /**
   * Returns the source id; the row stays `indexed_complete = 0` until `markComplete`.
   * An existing source loses its index data first.
   */
  prepareSource(source: IndexSource, existing?: StoredSource): number {
    if (existing === undefined) {
      return this.first(this.insertSource, [
        source.path,
        source.format,
        source.size,
        source.lastModified,
        source.folderPath,
      ]) as number;
    }
    this.db.transaction(() => {
      this.clearSource(existing.id);
      this.db.exec({
        sql: `UPDATE source SET format = ?, size = ?, mtime = ?, folder_path = ?, indexed_complete = 0 WHERE id = ?`,
        bind: [
          source.format,
          source.size,
          source.lastModified,
          source.folderPath,
          existing.id,
        ],
      });
    });
    return existing.id;
  }

  removeSource(sourceId: number): void {
    this.db.transaction(() => {
      this.clearSource(sourceId);
      this.db.exec({
        sql: `DELETE FROM source WHERE id = ?`,
        bind: [sourceId],
      });
    });
  }

  /** One transaction. Locations are only inserted, as the aggregate triggers fire on insert and delete. */
  writeBatch(
    sourceId: number,
    entries: readonly BatchEntry[],
    issues: readonly IssueEntry[],
  ): void {
    this.db.transaction(() => {
      for (const entry of entries) {
        const messageId =
          (this.first(this.messageIdByHash, [entry.hash]) as
            number | undefined) ?? this.addMessage(entry);
        this.run(this.insertLocation, [
          messageId,
          sourceId,
          entry.offset,
          entry.length,
          encodeLocationFlags(entry.flags),
        ]);
      }
      for (const issue of issues) {
        this.run(this.insertIssue, [
          sourceId,
          issue.kind,
          issue.offset,
          issue.detail,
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

  markComplete(sourceId: number): void {
    this.run(this.markCompleteStatement, [sourceId]);
  }

  close(): void {
    for (const statement of this.statements) statement.finalize();
  }

  // Message ids can be reused, so the FTS rows go in the same transaction as their message.
  private clearSource(sourceId: number): void {
    const { db } = this;
    db.exec(
      `CREATE TEMP TABLE IF NOT EXISTS affected(message_id INTEGER PRIMARY KEY);
       DELETE FROM temp.affected`,
    );
    db.exec({
      sql: `INSERT INTO temp.affected SELECT DISTINCT message_id FROM message_location WHERE source_id = ?`,
      bind: [sourceId],
    });
    db.exec({
      sql: `DELETE FROM message_location WHERE source_id = ?`,
      bind: [sourceId],
    });
    const orphans = `SELECT id FROM message WHERE location_count = 0 AND id IN (SELECT message_id FROM temp.affected)`;
    db.exec(`DELETE FROM fts WHERE rowid IN (${orphans})`);
    db.exec(`DELETE FROM fts_tri WHERE rowid IN (${orphans})`);
    db.exec(`DELETE FROM address WHERE message_id IN (${orphans})`);
    db.exec(`DELETE FROM attachment WHERE message_id IN (${orphans})`);
    db.exec(`DELETE FROM message WHERE id IN (${orphans})`);
    db.exec({
      sql: `DELETE FROM index_issue WHERE source_id = ?`,
      bind: [sourceId],
    });
    db.exec(`DELETE FROM temp.affected`);
  }

  // A parsed entry (or a failed parse) is new; a duplicate points at an earlier insert or a stored row.
  private resolveMessage(
    entry: BatchEntry,
    insertedIds: Map<string, number>,
  ): number {
    if (entry.parsed === undefined) {
      return this.first(this.messageIdByHash, [entry.hash]) as number;
    }
    const messageId = this.addMessage(entry);
    insertedIds.set(entry.hash, messageId);
    return messageId;
  }

  private addMessage(entry: BatchEntry): number {
    const { parsed } = entry;
    const messageId = this.first(this.insertMessage, [
      entry.hash,
      parsed?.messageId ?? null,
      entry.date,
      parsed?.subject ?? '',
      parsed?.from?.name ?? '',
      parsed?.from?.email ?? '',
      parsed?.hasAttachment ? 1 : 0,
      entry.length,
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
      ]);
    }
    for (const { filename, mimeType, size } of parsed.attachments) {
      this.run(this.insertAttachment, [messageId, filename, mimeType, size]);
    }
    // Queries are NFC, so LIKE and the FTS tokenizers need NFC text; macOS mail is often NFD.
    const subject = parsed.subject.normalize('NFC');
    const sender = senderText(parsed);
    const recipients = recipientsText(parsed);
    this.run(this.insertFts, [
      messageId,
      subject,
      sender,
      recipients,
      parsed.bodyText,
      attachmentNamesText(parsed),
    ]);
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
