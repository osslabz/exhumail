import { describe, expect, it } from 'vitest';
import {
  entriesFromDrop,
  readDroppedFolder,
} from '../../../../src/ui/folderAccess/droppedFolder.ts';
import {
  directoryEntryOf,
  fakeDirectoryEntry,
  fakeFileEntry,
  unreadableDirectoryEntry,
  unreadableFileEntry,
} from '../../helpers/fakeFileSystemEntry.ts';

describe('entriesFromDrop', () => {
  const itemsOf = (entries: (FileSystemEntry | null)[]) =>
    entries.map((entry) => ({
      webkitGetAsEntry: () => entry,
    })) as unknown as DataTransferItemList;

  it('keeps the order and filters out null items', () => {
    const first = fakeFileEntry('a.txt', 'a');
    const second = fakeFileEntry('b.txt', 'b');

    expect(entriesFromDrop(itemsOf([first, null, second]))).toEqual([
      first,
      second,
    ]);
  });

  it('leaves a folder plus a null item as one folder', async () => {
    const folder = fakeDirectoryEntry('Root', { 'a.txt': 'a' });

    const picked = await readDroppedFolder(
      entriesFromDrop(itemsOf([folder, null])),
    );

    expect(picked?.rootName).toBe('Root');
  });
});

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

  it('reads on when the child count is a multiple of the batch size', async () => {
    const children = Object.fromEntries(
      [1, 2, 3, 4].map((n) => [`f${n}.txt`, String(n)]),
    );

    const picked = await readDroppedFolder([
      fakeDirectoryEntry('Root', children, 2),
    ]);

    expect(picked?.files).toHaveLength(4);
  });

  it('keeps reading after a short batch', async () => {
    const entries = [1, 2, 3].map((n) => fakeFileEntry(`f${n}.txt`, 'x'));
    const batches = [[entries[0]], [entries[1], entries[2]], []];
    const root = {
      isFile: false,
      isDirectory: true,
      name: 'Root',
      createReader: () => ({
        readEntries: (success: FileSystemEntriesCallback) => {
          success(batches.shift() ?? []);
        },
      }),
    } as unknown as FileSystemDirectoryEntry;

    const picked = await readDroppedFolder([root]);

    expect(picked?.files).toHaveLength(3);
  });

  it('does not walk skipped directories', async () => {
    const dropped = directoryEntryOf('Root', [
      fakeFileEntry('Inbox', 'a'),
      directoryEntryOf('cache2', [unreadableFileEntry('entry')]),
      unreadableDirectoryEntry('extensions'),
      fakeFileEntry('prefs.js', 'p'),
    ]);

    const picked = await readDroppedFolder([dropped]);

    expect(picked?.files.map((f) => f.path)).toEqual(['Inbox', 'prefs.js']);
    expect(picked?.unreadableDirectories).toEqual([]);
  });

  it('walks a listed directory when no prefs.js sits beside it', async () => {
    const dropped = directoryEntryOf('Root', [
      fakeFileEntry('Inbox', 'a'),
      directoryEntryOf('cache2', [fakeFileEntry('entry', 'b')]),
    ]);

    const picked = await readDroppedFolder([dropped]);

    expect(picked?.files.map((f) => f.path)).toEqual(['Inbox', 'cache2/entry']);
  });

  it('keeps a file that cannot be read as an entry without a file', async () => {
    const dropped = directoryEntryOf('Root', [
      unreadableFileEntry('Locked'),
      fakeFileEntry('Inbox', 'a'),
    ]);

    const picked = await readDroppedFolder([dropped]);

    expect(
      picked?.files.map(({ path, file }) => [path, file !== null]),
    ).toEqual([
      ['Locked', false],
      ['Inbox', true],
    ]);
  });

  it('reports a subdirectory that cannot be listed and goes on', async () => {
    const dropped = directoryEntryOf('Root', [
      directoryEntryOf('Mail', [unreadableDirectoryEntry('Denied')]),
      fakeFileEntry('Inbox', 'a'),
    ]);

    const picked = await readDroppedFolder([dropped]);

    expect(picked?.files.map((f) => f.path)).toEqual(['Inbox']);
    expect(picked?.unreadableDirectories).toEqual(['Mail/Denied']);
  });

  it('fails when the dropped folder itself cannot be listed', async () => {
    await expect(
      readDroppedFolder([unreadableDirectoryEntry('Root')]),
    ).rejects.toThrow('denied');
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
