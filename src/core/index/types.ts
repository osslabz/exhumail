import type { DetectedMailbox } from '../archive/model';
import type { ReaderAnomalyKind } from '../readers/types';
import type { ByteSource } from '../source/sourceTree';

export interface IndexSource extends Readonly<DetectedMailbox> {
  blob(): Promise<ByteSource>;
}

/** What a walk of the source tree saw, so a source that went missing is told from one that could not be checked. */
export interface TreeWalk {
  hasFile(path: string): boolean;
  /** True for a path below a folder whose listing failed. */
  isUnlisted(path: string): boolean;
  /** True for a file the scan could not open or sniff. */
  isUnreadable(path: string): boolean;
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
  'parse-error' | 'read-error' | 'no-reader' | `anomaly:${ReaderAnomalyKind}`;
