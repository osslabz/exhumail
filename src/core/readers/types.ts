import type { MailboxFormat } from '../archive/model';
import type { ByteSource } from '../source/sourceTree';
import type { ReaderAnomalyKind } from './mailboxFormats';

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

export interface MailboxFormatDescriptor {
  readonly reader: MailboxReader;
  /** True when `head`, the first SNIFF_BYTES of a non-empty file (or all of a shorter one), starts a mailbox of this format. */
  sniff(head: Uint8Array): boolean;
  /** The folder is named by the mailbox file itself (mbox) or by the directory that holds it (The Bat!). */
  readonly folderNamedBy: 'file' | 'directory';
  /** The message as its sender wrote it, ready for `parseMessage` and `contentHash`. */
  messageContent(bytes: Uint8Array): Uint8Array;
  /** Suffix of the summary file a client keeps beside a mailbox (`.msf`); with one, a zero-length file is an empty mailbox. Matched exactly. */
  readonly summarySuffix?: string;
  /** Suffix of an index file in a folder's directory (`.tbi`); a directory with one but no mailbox of this format is an index-only folder. Matched without case. */
  readonly folderIndexSuffix?: string;
}
