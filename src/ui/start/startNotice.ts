import type { ScanCounts } from '../../core/archive/model';
import type { StartupNotice } from '../rememberedArchives/startup';

export interface NoArchiveResult {
  rootName: string;
  counts: ScanCounts;
}

export type StartNotice =
  | StartupNotice
  | { kind: 'unreadable'; rootName: string; reason: string }
  | { kind: 'not-a-single-folder' }
  | { kind: 'no-permission'; rootName: string }
  | { kind: 'close-failed'; reason: string }
  | { kind: 'removed'; rootName: string }
  | { kind: 'remove-failed'; rootName: string; reason: string };

const displayName = (rootName: string) => rootName.normalize('NFC');

export function describeStartNotice(notice: StartNotice): string {
  switch (notice.kind) {
    case 'unreadable':
      return `Exhumail cannot read ${displayName(notice.rootName)}: ${notice.reason}`;
    case 'unknown-archive':
      return `No remembered archive "${notice.archiveId}".`;
    case 'not-a-single-folder':
      return 'Drop one folder. Exhumail opens the folder that holds your mail.';
    case 'no-permission':
      return `Exhumail has no permission to read ${displayName(notice.rootName)}.`;
    case 'close-failed':
      return `Exhumail could not close the archive: ${notice.reason}`;
    case 'removed':
      return `Removed ${displayName(notice.rootName)} from this browser.`;
    case 'remove-failed':
      return `Exhumail could not remove ${displayName(notice.rootName)}: ${notice.reason}`;
  }
}
