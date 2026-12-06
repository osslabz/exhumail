import { describe, expect, it } from 'vitest';
import { elementAt } from '../../../../src/core/indexedAccess.ts';
import {
  listSourceTree,
  readHead,
  type ListedFile,
} from '../../../../src/core/source/sourceTree.ts';
import { collect } from '../../helpers/collect.ts';
import { defined } from '../../../shared/defined.ts';

const listed = (path: string, content = 'x', lastModified = 1): ListedFile => ({
  path,
  file: new File([content], defined(path.split('/').pop(), 'a file name'), {
    lastModified,
  }),
});

describe('listSourceTree', () => {
  it('yields one entry per file with its path, size and lastModified', async () => {
    const tree = listSourceTree('root', [
      listed('a/b.txt', 'hello', 42),
      listed('c.txt', 'hi', 7),
    ]);
    const entries = await collect(tree.entries());
    expect(
      entries.map(({ path, size, lastModified }) => ({
        path,
        size,
        lastModified,
      })),
    ).toEqual([
      { path: 'a/b.txt', size: 5, lastModified: 42 },
      { path: 'c.txt', size: 2, lastModified: 7 },
    ]);
  });

  it('yields an unreadable file as a 0-byte entry whose blob() rejects', async () => {
    const tree = listSourceTree('root', [{ path: 'a/locked', file: null }]);
    const [entry] = await collect(tree.entries());
    expect(entry).toMatchObject({ path: 'a/locked', size: 0, lastModified: 0 });
    await expect(entry?.blob()).rejects.toThrow();
  });

  it('reports each unreadable directory through the callback', async () => {
    const tree = listSourceTree('root', [], ['a/b', 'c']);
    const reported: string[] = [];
    await collect(
      tree.entries({ onUnreadableDirectory: (path) => reported.push(path) }),
    );
    expect(reported).toEqual(['a/b', 'c']);
  });

  it('exposes the root name', () => {
    expect(listSourceTree('Profile', []).rootName).toBe('Profile');
  });

  it('omits files below a skipped directory at any depth', async () => {
    const tree = listSourceTree('root', [
      listed('prefs.js'),
      listed('cache2/a'),
      listed('x/cache2/b'),
      listed('cache2x/c'),
      listed('q/prefs.js'),
      listed('q/cache2'),
    ]);
    const entries = await collect(
      tree.entries({
        skipDirectory: (n, siblings) =>
          n === 'cache2' && siblings.has('prefs.js'),
      }),
    );
    expect(entries.map((e) => e.path)).toEqual([
      'prefs.js',
      'x/cache2/b',
      'cache2x/c',
      'q/prefs.js',
      'q/cache2',
    ]);
  });

  it('passes each directory the names beside it', async () => {
    const tree = listSourceTree('root', [
      listed('p/prefs.js'),
      listed('p/cache2/x'),
      listed('p/Mail/y'),
    ]);
    const seen = new Map<string, string[]>();
    await collect(
      tree.entries({
        skipDirectory: (n, siblings) => {
          seen.set(n, [...siblings].sort());
          return false;
        },
      }),
    );
    expect(seen.get('cache2')).toEqual(['Mail', 'cache2', 'prefs.js']);
  });

  it("blob() returns the file's bytes", async () => {
    const entry = elementAt(
      await collect(listSourceTree('root', [listed('a', 'abc')]).entries()),
      0,
    );
    const bytes = new Uint8Array(await (await entry.blob()).arrayBuffer());
    expect([...bytes]).toEqual([97, 98, 99]);
  });
});

describe('readHead', () => {
  it('returns at most the requested bytes', async () => {
    const file = new File(['hello'], 'f');
    expect((await readHead(file, 3)).length).toBe(3);
    expect((await readHead(file, 10)).length).toBe(5);
  });
});
