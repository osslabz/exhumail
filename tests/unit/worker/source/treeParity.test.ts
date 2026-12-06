import { describe, expect, it } from 'vitest';
import { isSkippedDirectory } from '../../../../src/core/archive/skipLists.ts';
import {
  listSourceTree,
  type SourceTree,
  type SourceTreeOptions,
} from '../../../../src/core/source/sourceTree.ts';
import { directorySourceTree } from '../../../../src/worker/source/directorySourceTree.ts';
import { collect } from '../../helpers/collect.ts';
import { defined } from '../../../shared/defined.ts';
import { fakeDirectoryHandle } from '../../helpers/fakeDirectoryHandle.ts';

const bothTrees = (shape: Record<string, string>) => ({
  fromList: listSourceTree(
    'root',
    Object.entries(shape).map(([path, content]) => ({
      path,
      file: new File([content], defined(path.split('/').pop(), 'a file name')),
    })),
  ),
  fromHandle: directorySourceTree(fakeDirectoryHandle('root', shape)),
});

const paths = async (tree: SourceTree, options?: SourceTreeOptions) =>
  (await collect(tree.entries(options))).map((e) => e.path).sort();

describe('file list and directory handle trees', () => {
  it('list the same relative paths, NFD preserved', async () => {
    const nfd = 'cafe\u0301.txt';
    const { fromList, fromHandle } = bothTrees({
      'a.txt': 'a',
      [`dir/${nfd}`]: 'b',
      'dir/sub/c.txt': 'c',
    });

    expect(await paths(fromHandle)).toEqual(await paths(fromList));
    expect(await paths(fromHandle)).toContain(`dir/${nfd}`);
  });

  it('skip the same directories', async () => {
    const { fromList, fromHandle } = bothTrees({
      'prefs.js': 'p',
      'cache2/x': 'x',
      'Mail/cache2/y': 'y',
    });
    const options = { skipDirectory: isSkippedDirectory };

    expect(await paths(fromList, options)).toEqual([
      'Mail/cache2/y',
      'prefs.js',
    ]);
    expect(await paths(fromHandle, options)).toEqual([
      'Mail/cache2/y',
      'prefs.js',
    ]);
  });
});
