import type { ScanCounts } from '../../core/archive/model';
import { countLabel } from '../text/countLabel';

export function describeScan(counts: ScanCounts): string {
  const parts = [
    `${countLabel(counts.mailboxes, 'mailbox', 'mailboxes')} found`,
    `${countLabel(counts.files, 'file', 'files')} scanned`,
  ];
  if (counts.indexOnlyFolders > 0) {
    parts.push(
      `${countLabel(counts.indexOnlyFolders, 'folder', 'folders')} skipped (index only)`,
    );
  }
  if (counts.unreadable > 0) {
    parts.push(
      countLabel(counts.unreadable, 'unreadable item', 'unreadable items'),
    );
  }
  return `${parts.join(', ')}.`;
}
