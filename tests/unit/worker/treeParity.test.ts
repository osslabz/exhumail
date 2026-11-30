import { describe, expect, it } from 'vitest';
import {
  listSourceTree,
  type SourceTree,
} from '../../../src/core/source/sourceTree.ts';
import { directorySourceTree } from '../../../src/worker/source/directorySourceTree.ts';
import { collect } from '../helpers/collect.ts';
import { fakeDirectoryHandle } from '../helpers/fakeDirectoryHandle.ts';

describe('file list and directory handle trees', () => {
  it('list the same relative paths, NFD preserved', async () => {
    const nfd = 'cafe\u0301.txt';
    const shape = { 'a.txt': 'a', [`dir/${nfd}`]: 'b', 'dir/sub/c.txt': 'c' };
    const fromList = listSourceTree(
      'root',
      Object.entries(shape).map(([path, content]) => ({
        path,
        file: new File([content], path.split('/').pop()!),
      })),
    );
    const fromHandle = directorySourceTree(fakeDirectoryHandle('root', shape));

    const paths = async (tree: SourceTree) =>
      (await collect(tree.entries())).map((e) => e.path).sort();

    expect(await paths(fromHandle)).toEqual(await paths(fromList));
    expect(await paths(fromHandle)).toContain(`dir/${nfd}`);
  });
});
