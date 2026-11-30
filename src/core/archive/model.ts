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
