import type { DetectedMailbox } from '../archive/model';
import type { ReaderAnomalyKind } from '../readers/mailboxFormats';
import type { ByteSource } from '../source/sourceTree';

export interface IndexSource extends Readonly<DetectedMailbox> {
  blob(): Promise<ByteSource>;
}

export interface ProgressCounts {
  bytesRead: number;
  bytesTotal: number;
  /** Raw messages committed, duplicates included. */
  messages: number;
  errors: number;
}

export interface IndexProgress {
  source: (ProgressCounts & { path: string }) | null;
  total: ProgressCounts & { sourcesDone: number; sourcesTotal: number };
}

export type SourceOutcome =
  'indexed' | 'unchanged' | 'removed' | 'failed' | 'cancelled';

export interface SourceReport {
  path: string;
  outcome: SourceOutcome;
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
  sources: SourceReport[];
  messagesRead: number;
  messagesAdded: number;
  bytesRead: number;
}

export type IssueKind =
  'parse-error' | 'read-error' | `anomaly:${ReaderAnomalyKind}`;
