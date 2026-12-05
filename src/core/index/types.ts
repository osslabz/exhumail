import type { DetectedMailbox } from '../archive/model';
import type { ReaderAnomalyKind } from '../readers/mailboxFormats';
import type { ByteSource } from '../source/sourceTree';

export interface MailboxFile extends Readonly<DetectedMailbox> {
  blob(): Promise<ByteSource>;
}

export interface ProgressCounts {
  bytesRead: number;
  bytesTotal: number;
  /** Raw messages committed, duplicates included. */
  messages: number;
  errors: number;
}

/** Counts over every mailbox of the archive, starting from what the index already holds. */
export interface ArchiveProgress {
  messages: number;
  bytesRead: number;
  bytesTotal: number;
  mailboxesDone: number;
  mailboxesTotal: number;
}

export interface IndexProgress {
  mailbox: (ProgressCounts & { path: string; folderPath: string }) | null;
  /** This run only. */
  total: ProgressCounts & { mailboxesDone: number; mailboxesTotal: number };
  archive: ArchiveProgress;
}

export type MailboxOutcome =
  'indexed' | 'unchanged' | 'removed' | 'failed' | 'cancelled';

export interface MailboxReport {
  path: string;
  outcome: MailboxOutcome;
  /** Raw messages committed, duplicates included. */
  messages: number;
  /** Messages that were already in the index, from this source or another. */
  duplicates: number;
  parseErrors: number;
  anomalies: number;
  readError?: string;
}

export interface IndexRunSummary {
  status: 'completed' | 'cancelled';
  mailboxes: MailboxReport[];
  messagesRead: number;
  messagesAdded: number;
  bytesRead: number;
}

export type IssueKind =
  'parse-error' | 'read-error' | `anomaly:${ReaderAnomalyKind}`;
