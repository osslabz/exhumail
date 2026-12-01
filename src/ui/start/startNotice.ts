import type { StartupNotice } from '../archives/startup';

export type StartNotice =
  | StartupNotice
  | { kind: 'not-a-single-folder' }
  | { kind: 'no-permission'; rootName: string }
  | { kind: 'close-failed'; reason: string };

const displayName = (rootName: string) => rootName.normalize('NFC');

export function describeStartNotice(notice: StartNotice): string {
  switch (notice.kind) {
    case 'unreadable':
      return `Exhumail can't read ${displayName(notice.rootName)}: ${notice.reason}`;
    case 'unknown-archive':
      return `No remembered archive "${notice.archiveId}".`;
    case 'not-a-single-folder':
      return 'Drop a single folder.';
    case 'no-permission':
      return `Exhumail has no permission to read ${displayName(notice.rootName)}.`;
    case 'close-failed':
      return `Exhumail could not close the archive: ${notice.reason}`;
  }
}
