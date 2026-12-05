import { buildFolderTree } from '../../core/archive/folderTree';
import type { DetectedMailbox, FolderNode } from '../../core/archive/model';
import type { IndexReport } from '../../core/index/indexReport';

/** The folder tree of an archive whose folder isn't open, rebuilt from what the index recorded. */
export function folderTreeFromReport(
  rootName: string,
  report: IndexReport,
): FolderNode {
  const mailboxes = report.mailboxes.map(
    ({ path, format, size, lastModified, folderPath }): DetectedMailbox => ({
      path,
      format,
      size,
      lastModified,
      folderPath,
    }),
  );
  return buildFolderTree(rootName, mailboxes);
}
