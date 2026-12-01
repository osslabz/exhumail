import { describe, expect, it } from 'vitest';
import { directorySourceTree } from '../../../src/worker/source/directorySourceTree.ts';
import { collect } from '../helpers/collect.ts';
import { fakeDirectoryHandle } from '../helpers/fakeDirectoryHandle.ts';

describe('directorySourceTree', () => {
  it("yields nested files with '/'-joined paths relative to the root", async () => {
    const handle = fakeDirectoryHandle('root', {
      'a.txt': '1',
      'dir/b.txt': '2',
      'dir/sub/c.txt': '3',
    });
    const entries = await collect(directorySourceTree(handle).entries());
    expect(entries.map((e) => e.path).sort()).toEqual([
      'a.txt',
      'dir/b.txt',
      'dir/sub/c.txt',
    ]);
  });

  it('takes the root name from the handle', () => {
    expect(
      directorySourceTree(fakeDirectoryHandle('Profiles', {})).rootName,
    ).toBe('Profiles');
  });

  it('reports size and lastModified from the file', async () => {
    const handle = fakeDirectoryHandle('root', { 'a.txt': 'hello' }, 1234);
    const [entry] = await collect(directorySourceTree(handle).entries());
    expect(entry).toMatchObject({ path: 'a.txt', size: 5, lastModified: 1234 });
    expect((await entry.blob()).size).toBe(5);
  });

  it('reads a fresh file snapshot for every blob()', async () => {
    let content = 'one';
    const file = {
      kind: 'file',
      name: 'a',
      getFile: () => Promise.resolve(new File([content], 'a')),
    };
    const handle = {
      kind: 'directory',
      name: 'root',
      // eslint-disable-next-line @typescript-eslint/require-await -- AsyncIterable contract
      async *entries() {
        yield ['a', file];
      },
    } as unknown as FileSystemDirectoryHandle;
    const [entry] = await collect(directorySourceTree(handle).entries());

    content = 'changed!';

    expect(
      new TextDecoder().decode(await (await entry.blob()).arrayBuffer()),
    ).toBe('changed!');
  });

  it('never opens a skipped directory', async () => {
    const handle = fakeDirectoryHandle('root', {
      'keep/a': '1',
      'cache2/b': '2',
      'cache2/deep/c': '3',
    });
    const entries = await collect(
      directorySourceTree(handle).entries({
        skipDirectory: (n) => n === 'cache2',
      }),
    );
    expect(entries.map((e) => e.path)).toEqual(['keep/a']);
    expect(handle.entriesCalls.get('cache2')).toBeUndefined();
    expect(handle.entriesCalls.get('keep')).toBe(1);
  });

  it('yields a file whose getFile() fails as unreadable and keeps walking', async () => {
    const handle = fakeDirectoryHandle(
      'root',
      { a: '1', bad: '2', z: '3' },
      1,
      ['bad'],
    );
    const entries = await collect(directorySourceTree(handle).entries());
    expect(entries.map((e) => e.path)).toEqual(['a', 'bad', 'z']);
    const bad = entries[1];
    expect(bad).toMatchObject({ size: 0, lastModified: 0 });
    await expect(bad.blob()).rejects.toThrow('cannot read bad');
  });

  it('skips a directory whose entries() fails, reports it and keeps walking', async () => {
    const handle = fakeDirectoryHandle(
      'root',
      { a: '1', 'dir/bad/x': '2', 'dir/y': '3', z: '4' },
      1,
      ['dir/bad'],
    );
    const reported: { path: string; message: string }[] = [];
    const entries = await collect(
      directorySourceTree(handle).entries({
        onUnreadableDirectory: (path, error) =>
          reported.push({ path, message: (error as Error).message }),
      }),
    );
    expect(entries.map((e) => e.path).sort()).toEqual(['a', 'dir/y', 'z']);
    expect(reported).toEqual([
      { path: 'dir/bad', message: 'cannot list dir/bad' },
    ]);
  });

  it('rejects when the root itself cannot be listed', async () => {
    const handle = fakeDirectoryHandle('root', { a: '1' }, 1, ['']);
    await expect(
      collect(directorySourceTree(handle).entries()),
    ).rejects.toThrow('cannot list');
  });
});
