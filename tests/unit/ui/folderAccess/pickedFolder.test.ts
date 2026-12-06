import { describe, expect, it } from 'vitest';
import {
  listSourceTree,
  type SourceTree,
} from '../../../../src/core/source/sourceTree.ts';
import { pickedFolderFromFiles } from '../../../../src/ui/folderAccess/pickedFolder.ts';
import { directorySourceTree } from '../../../../src/worker/source/directorySourceTree.ts';
import { collect } from '../../helpers/collect.ts';
import { defined } from '../../../shared/defined.ts';
import { fakeDirectoryHandle } from '../../helpers/fakeDirectoryHandle.ts';

function fileAt(webkitRelativePath: string): File {
  const file = new File(
    ['x'],
    defined(webkitRelativePath.split('/').pop(), 'a file name'),
  );
  Object.defineProperty(file, 'webkitRelativePath', {
    value: webkitRelativePath,
  });
  return file;
}

describe('pickedFolderFromFiles', () => {
  it('splits the root folder from each path', () => {
    const picked = pickedFolderFromFiles([fileAt('root/a/b.txt')]);

    expect(picked?.rootName).toBe('root');
    expect(picked?.files.map((f) => f.path)).toEqual(['a/b.txt']);
  });

  it('strips only the leading root segment', () => {
    const picked = pickedFolderFromFiles([
      fileAt('Root/Mail/Inbox'),
      fileAt('Root/top.txt'),
    ]);

    expect(picked?.rootName).toBe('Root');
    expect(picked?.files.map((f) => f.path)).toEqual(['Mail/Inbox', 'top.txt']);
  });

  it('returns undefined for an empty selection', () => {
    expect(pickedFolderFromFiles([])).toBeUndefined();
  });

  it('yields the same paths as the directory handle tree, NFD preserved', async () => {
    const nfd = 'cafe\u0301.txt';
    const shape = { 'a.txt': 'a', [`dir/${nfd}`]: 'b', 'dir/sub/c.txt': 'c' };
    const picked = defined(
      pickedFolderFromFiles(
        Object.keys(shape).map((path) => fileAt(`root/${path}`)),
      ),
      'a picked folder',
    );
    const fromList = listSourceTree(picked.rootName, picked.files);
    const fromHandle = directorySourceTree(fakeDirectoryHandle('root', shape));

    const paths = async (tree: SourceTree) =>
      (await collect(tree.entries())).map((e) => e.path).sort();

    expect(fromList.rootName).toBe(fromHandle.rootName);
    expect(await paths(fromList)).toEqual(await paths(fromHandle));
    expect(await paths(fromList)).toContain(`dir/${nfd}`);
    expect(nfd).not.toBe(nfd.normalize('NFC'));
  });

  it('skips a file without a folder segment', () => {
    const picked = pickedFolderFromFiles([
      fileAt('stray.txt'),
      fileAt('root/a.txt'),
    ]);

    expect(picked?.files.map((f) => f.path)).toEqual(['a.txt']);
  });
});
