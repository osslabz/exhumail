import type { MailboxFormat } from '../archive/model';
import type { ByteSource } from '../source/sourceTree';

export const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024;

export interface MessageFlags {
  known: boolean;
  deleted: boolean;
  read: boolean;
  answered: boolean;
  flagged: boolean;
  forwarded: boolean;
}

export interface RawMessage {
  offset: number;
  length: number;
  bytes: Uint8Array;
  flags: MessageFlags;
  receivedAt?: number;
}

export type ReaderAnomalyKind =
  | 'missing-leading-separator'
  | 'bad-file-header-length'
  | 'truncated-file-header'
  | 'bad-record-magic'
  | 'bad-record-header-length'
  | 'record-exceeds-file';

export interface ReaderAnomaly {
  offset: number;
  kind: ReaderAnomalyKind;
  /** Where reading resumed: the next record magic, or the source size when none followed. */
  resumeOffset?: number;
}

export interface ReadOptions {
  chunkSize?: number;
  signal?: AbortSignal;
  onAnomaly?: (anomaly: ReaderAnomaly) => void;
}

export interface MailboxReader {
  readonly format: MailboxFormat;
  read(source: ByteSource, options?: ReadOptions): AsyncIterable<RawMessage>;
}
