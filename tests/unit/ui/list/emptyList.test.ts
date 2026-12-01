import { describe, expect, it } from 'vitest';
import { describeEmptyList } from '../../../../src/ui/list/emptyList.ts';

describe('empty list', () => {
  it('says why the list is empty', () => {
    expect(
      describeEmptyList({ query: 'x', indexing: false, folderName: null }),
    ).toEqual({
      text: 'No messages match this search.',
      offerAllFolders: false,
    });
    expect(
      describeEmptyList({ query: 'x', indexing: true, folderName: 'Archiv' }),
    ).toEqual({
      text: 'No messages match this search in Archiv.',
      offerAllFolders: true,
    });
    expect(
      describeEmptyList({ query: '  ', indexing: true, folderName: null }),
    ).toEqual({
      text: 'Messages appear here as they are indexed.',
      offerAllFolders: false,
    });
    expect(
      describeEmptyList({ query: '', indexing: false, folderName: 'Inbox' }),
    ).toEqual({ text: 'This folder is empty.', offerAllFolders: false });
  });
});
