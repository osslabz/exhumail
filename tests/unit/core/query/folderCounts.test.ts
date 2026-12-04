import type { Database } from '@sqlite.org/sqlite-wasm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listFolderCounts } from '../../../../src/core/query/folderCounts';
import { buildExpungedCopyIndex } from '../../helpers/expungedCopyIndex';
import { buildQueryCorpus } from '../../helpers/queryCorpus';

describe('listFolderCounts', () => {
  let db: Database;

  beforeAll(async () => {
    db = await buildQueryCorpus();
  });

  afterAll(() => {
    db.close();
  });

  it('counts distinct visible messages per folder, ordered by path', () => {
    expect(listFolderCounts(db, { includeDeleted: false })).toEqual([
      {
        folderPath: 'ImapMail/imap.example.com/Büro'.normalize('NFD'),
        messages: 2,
      },
      { folderPath: 'Mail/Local Folders/Inbox', messages: 3 },
      { folderPath: 'Mail/Local Folders/Inbox/Archiv', messages: 3 },
    ]);
  });

  it('counts deleted messages when asked', () => {
    const inbox = listFolderCounts(db, { includeDeleted: true }).find(
      ({ folderPath }) => folderPath === 'Mail/Local Folders/Inbox',
    );
    expect(inbox?.messages).toBe(4);
  });
});

describe('listFolderCounts with an expunged copy', () => {
  let db: Database;

  beforeAll(async () => {
    db = await buildExpungedCopyIndex();
  });

  afterAll(() => {
    db.close();
  });

  it('counts a moved message only where it lives', () => {
    expect(listFolderCounts(db, { includeDeleted: false })).toEqual([
      { folderPath: 'Inbox', messages: 1 },
    ]);
  });

  it('counts a fully expunged message in each of its folders when asked', () => {
    expect(listFolderCounts(db, { includeDeleted: true })).toEqual([
      { folderPath: 'Inbox', messages: 1 },
      { folderPath: 'Old', messages: 1 },
      { folderPath: 'Trash', messages: 1 },
    ]);
  });
});
