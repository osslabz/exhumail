import type { Database } from '@sqlite.org/sqlite-wasm';
import type { MailboxFormat } from '../archive/model';
import type { IssueKind } from './types';

export interface IssueCount {
  kind: IssueKind;
  count: number;
}

export interface IndexedMailbox {
  path: string;
  format: MailboxFormat;
  size: number;
  lastModified: number;
  folderPath: string;
  /** Location rows of the source. */
  messages: number;
  complete: boolean;
  /** Sorted by kind. */
  issues: IssueCount[];
}

export interface IndexReport {
  /** Sorted by path. */
  mailboxes: IndexedMailbox[];
}

export function readIndexReport(db: Database): IndexReport {
  const issuesBySource = new Map<number, IssueCount[]>();
  for (const row of db.selectObjects(
    `SELECT source_id, kind, count(*) AS count FROM index_issue GROUP BY source_id, kind ORDER BY kind`,
  )) {
    const id = row.source_id as number;
    const issues = issuesBySource.get(id) ?? [];
    issues.push({ kind: row.kind as IssueKind, count: row.count as number });
    issuesBySource.set(id, issues);
  }
  const sources = db
    .selectObjects(
      `SELECT s.id, s.path, s.format, s.size, s.mtime, s.folder_path, s.indexed_complete,
        (SELECT count(*) FROM message_location l WHERE l.source_id = s.id) AS messages
      FROM source s ORDER BY s.path`,
    )
    .map((row): IndexedMailbox => ({
      path: row.path as string,
      format: row.format as MailboxFormat,
      size: row.size as number,
      lastModified: row.mtime as number,
      folderPath: row.folder_path as string,
      messages: row.messages as number,
      complete: row.indexed_complete === 1,
      issues: issuesBySource.get(row.id as number) ?? [],
    }));
  return { mailboxes: sources };
}
