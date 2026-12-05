import { describe, expect, it } from 'vitest';
import { buildFolderTree } from '../../../../src/core/archive/folderTree.ts';
import type { DetectedMailbox } from '../../../../src/core/archive/model.ts';
import type { IndexReport } from '../../../../src/core/index/indexReport.ts';
import { folderTreeFromReport } from '../../../../src/ui/archive/indexedTree.ts';

const LOCAL = 'Mail/Local Folders';

const MAILBOXES: DetectedMailbox[] = [
  {
    path: `${LOCAL}/Bulk`,
    format: 'mbox',
    size: 1200,
    lastModified: 1_600_000_000_000,
    folderPath: `${LOCAL}/Bulk`,
  },
  {
    path: `${LOCAL}/Inbox`,
    format: 'mbox',
    size: 9000,
    lastModified: 1_600_000_100_000,
    folderPath: `${LOCAL}/Inbox`,
  },
  {
    path: `${LOCAL}/Inbox.sbd/Archiv`,
    format: 'mbox',
    size: 400,
    lastModified: 1_600_000_200_000,
    folderPath: `${LOCAL}/Inbox/Archiv`,
  },
];

describe('folderTreeFromReport', () => {
  it('builds the same tree as the scan', () => {
    const report: IndexReport = {
      mailboxes: MAILBOXES.map((mailbox, index) => ({
        ...mailbox,
        messages: 10 * index,
        complete: index !== 1,
        issues: index === 2 ? [{ kind: 'parse-error', count: 1 }] : [],
      })),
    };

    expect(folderTreeFromReport('reader-cases', report)).toEqual(
      buildFolderTree('reader-cases', MAILBOXES),
    );
  });

  it('gives an empty index a bare root', () => {
    expect(folderTreeFromReport('empty', { mailboxes: [] })).toEqual(
      buildFolderTree('empty', []),
    );
  });
});
