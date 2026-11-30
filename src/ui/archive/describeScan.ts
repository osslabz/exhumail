import type { ScanCounts } from '../../core/archive/model';

const count = (n: number, singular: string, plural = `${singular}s`) =>
  `${n} ${n === 1 ? singular : plural}`;

export function describeScan(counts: ScanCounts): string {
  const parts = [
    `${count(counts.mailboxes, 'mailbox', 'mailboxes')} found`,
    `${count(counts.files, 'file')} scanned`,
  ];
  if (counts.indexOnlyFolders > 0) {
    parts.push(
      `${count(counts.indexOnlyFolders, 'folder')} skipped (index only)`,
    );
  }
  if (counts.unreadable > 0) {
    parts.push(count(counts.unreadable, 'unreadable item'));
  }
  return `${parts.join(', ')}.`;
}
