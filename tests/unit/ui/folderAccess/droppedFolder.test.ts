import { describe, expect, it } from 'vitest';
import { readDroppedFolder } from '../../../../src/ui/folderAccess/droppedFolder.ts';
import {
  fakeDirectoryEntry,
  fakeFileEntry,
} from '../../helpers/fakeFileSystemEntry.ts';

describe('readDroppedFolder', () => {
  it('collects nested files with paths relative to the dropped folder', async () => {
    const dropped = fakeDirectoryEntry('Root', {
      'top.txt': 'a',
      Mail: { 'Inbox.mbox': 'b', Sub: { 'deep.eml': 'c' } },
    });

    const picked = await readDroppedFolder([dropped]);

    expect(picked?.rootName).toBe('Root');
    expect(picked?.files.map((f) => f.path).sort()).toEqual([
      'Mail/Inbox.mbox',
      'Mail/Sub/deep.eml',
      'top.txt',
    ]);
  });

  it('keeps reading until an empty batch', async () => {
    const children = Object.fromEntries(
      [1, 2, 3, 4, 5].map((n) => [`f${n}.txt`, String(n)]),
    );

    const picked = await readDroppedFolder([
      fakeDirectoryEntry('Root', children, 2),
    ]);

    expect(picked?.files).toHaveLength(5);
  });

  it('returns null for a dropped file', async () => {
    expect(await readDroppedFolder([fakeFileEntry('a.txt', 'a')])).toBeNull();
  });

  it('returns null for two dropped folders', async () => {
    const result = await readDroppedFolder([
      fakeDirectoryEntry('One', {}),
      fakeDirectoryEntry('Two', {}),
    ]);

    expect(result).toBeNull();
  });

  it('returns null for nothing dropped', async () => {
    expect(await readDroppedFolder([])).toBeNull();
  });
});
