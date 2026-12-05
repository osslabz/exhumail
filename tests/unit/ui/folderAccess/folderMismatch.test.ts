import { describe, expect, it } from 'vitest';
import { describeFolderMismatch } from '../../../../src/ui/folderAccess/folderMismatch.ts';

describe('describeFolderMismatch', () => {
  it('asks whether to use another folder for the open archive', () => {
    expect(describeFolderMismatch({ kind: 'other-folder' })).toEqual({
      question:
        'This folder is not the one this archive was made from. Use it anyway?',
      decline: 'Cancel',
      accept: 'Use this folder',
    });
  });

  it("asks whether to use a folder with the archive's name but other mailboxes for the open archive", () => {
    expect(describeFolderMismatch({ kind: 'other-mailboxes' })).toEqual({
      question:
        "This folder has the archive's name, but some of its mailboxes are smaller or gone. Use it for this archive?",
      decline: 'Cancel',
      accept: 'Use this folder',
    });
  });

  it('asks whether to update a same-named archive or keep both', () => {
    expect(
      describeFolderMismatch({ kind: 'same-name', rootName: 'März' }),
    ).toEqual({
      question:
        'Exhumail remembers a folder named März with other mailboxes. Update that archive from this folder, or keep both?',
      decline: 'Keep both',
      accept: 'Update archive',
    });
  });
});
