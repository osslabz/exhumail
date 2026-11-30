export type MailboxFormat = 'mbox' | 'tbb';

export interface DetectedMailbox {
  path: string;
  format: MailboxFormat;
  size: number;
  lastModified: number;
  folderPath: string;
}

export interface FolderNode {
  name: string;
  path: string;
  mailboxes: DetectedMailbox[];
  children: FolderNode[];
}

export interface ScanCounts {
  files: number;
  skippedByExtension: number;
  sniffed: number;
  unreadable: number;
  mailboxes: number;
  mailboxBytes: number;
  indexOnlyFolders: number;
}

export interface ScanResult {
  rootName: string;
  mailboxes: DetectedMailbox[];
  tree: FolderNode;
  counts: ScanCounts;
  /** Files that could not be opened or sniffed, sorted. */
  unreadablePaths: string[];
  /** Directories whose listing failed, sorted. */
  unlistedPaths: string[];
}

export const MEMORY_MODE_LIMIT_BYTES = 1_000_000_000;

export const exceedsMemoryModeLimit = (counts: ScanCounts): boolean =>
  counts.mailboxBytes > MEMORY_MODE_LIMIT_BYTES;
