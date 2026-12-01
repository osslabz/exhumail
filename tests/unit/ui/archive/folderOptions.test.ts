import { describe, expect, it } from 'vitest';
import { buildFolderTree } from '../../../../src/core/archive/folderTree.ts';
import type { DetectedMailbox } from '../../../../src/core/archive/model.ts';
import { folderOptions } from '../../../../src/ui/archive/folderOptions.ts';

const mailbox = (path: string, folderPath: string): DetectedMailbox => ({
  path,
  format: 'mbox',
  size: 1,
  lastModified: 0,
  folderPath,
});

const LOCAL = 'Mail/Local Folders';

describe('folderOptions', () => {
  it('lists folders in tree order with display labels', () => {
    const root = buildFolderTree('reader-cases', [
      mailbox(`${LOCAL}/Bulk`, `${LOCAL}/Bulk`),
      mailbox(`${LOCAL}/Inbox`, `${LOCAL}/Inbox`),
      mailbox(`${LOCAL}/Inbox.sbd/Archiv`, `${LOCAL}/Inbox/Archiv`),
    ]);

    expect(folderOptions(root)).toEqual([
      { value: 'Mail', label: 'Mail' },
      { value: LOCAL, label: 'Mail / Local Folders' },
      { value: `${LOCAL}/Bulk`, label: 'Mail / Local Folders / Bulk' },
      { value: `${LOCAL}/Inbox`, label: 'Mail / Local Folders / Inbox' },
      {
        value: `${LOCAL}/Inbox/Archiv`,
        label: 'Mail / Local Folders / Inbox / Archiv',
      },
    ]);
  });

  it('labels an NFD name in NFC and keeps its NFD value', () => {
    const nfd = 'Büro';
    const root = buildFolderTree('r', [mailbox(nfd, nfd)]);

    expect(folderOptions(root)).toEqual([
      { value: nfd, label: nfd.normalize('NFC') },
    ]);
  });

  it('lists nothing for a bare root', () => {
    expect(folderOptions(buildFolderTree('r', []))).toEqual([]);
  });
});
