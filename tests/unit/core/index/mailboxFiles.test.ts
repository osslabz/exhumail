import { describe, expect, it } from 'vitest';
import { detectArchive } from '../../../../src/core/archive/detectArchive';
import { elementAt } from '../../../../src/core/indexedAccess';
import {
  collectMailboxFiles,
  pairMailboxFiles,
} from '../../../../src/core/index/mailboxFiles';
import {
  listSourceTree,
  type ListedFile,
} from '../../../../src/core/source/sourceTree';
import { defined } from '../../../shared/defined';
import { queryCorpusMailboxes } from '../../helpers/queryCorpus';

function corpusFiles(): ListedFile[] {
  return [
    ...queryCorpusMailboxes().map(({ path, bytes }, index) => ({
      path,
      file: new File([bytes.slice()], path, { lastModified: 1000 + index }),
    })),
    { path: 'Mail/readme.txt', file: new File(['hello'], 'readme.txt') },
  ];
}

function listedFile(files: ListedFile[], path: string) {
  const listed = defined(
    files.find((entry) => entry.path === path),
    `${path} among the listed files`,
  );
  return defined(listed.file, `a readable file at ${path}`);
}

describe('collectMailboxFiles', () => {
  it('pairs detected mailboxes with tree entries', async () => {
    const files = corpusFiles();
    const tree = listSourceTree('archive', files);
    const {
      scan: { mailboxes },
    } = await detectArchive(tree);

    const { mailboxes: sources } = await collectMailboxFiles(
      tree,
      mailboxes,
      [],
      [],
    );

    expect(sources).toHaveLength(3);
    expect(sources.map(({ path }) => path)).toEqual(
      mailboxes.map(({ path }) => path),
    );
    for (const [index, source] of sources.entries()) {
      const mailbox = elementAt(mailboxes, index);
      expect(source).toMatchObject({
        format: 'mbox',
        folderPath: mailbox.folderPath,
        size: mailbox.size,
        lastModified: mailbox.lastModified,
      });
      const original = listedFile(files, source.path);
      const bytes = new Uint8Array(await (await source.blob()).arrayBuffer());
      expect(bytes).toEqual(new Uint8Array(await original.arrayBuffer()));
    }
  });

  it('pairs mailboxes with the entries it is given', async () => {
    const files = corpusFiles();
    const tree = listSourceTree('archive', files);
    const { scan, entries } = await detectArchive(tree);

    const { mailboxes: sources } = pairMailboxFiles(
      entries,
      scan.mailboxes,
      [],
      [],
    );

    expect(
      sources.map(({ path, size, lastModified }) => ({
        path,
        size,
        lastModified,
      })),
    ).toEqual(
      scan.mailboxes.map(({ path, size, lastModified }) => ({
        path,
        size,
        lastModified,
      })),
    );
    for (const source of sources) {
      const original = listedFile(files, source.path);
      const bytes = new Uint8Array(await (await source.blob()).arrayBuffer());
      expect(bytes).toEqual(new Uint8Array(await original.arrayBuffer()));
    }
  });

  it('takes size and modification time from the current entry', async () => {
    const files = corpusFiles();
    const {
      scan: { mailboxes },
    } = await detectArchive(listSourceTree('archive', files));
    const changed = files.map((entry) =>
      entry.path === elementAt(mailboxes, 0).path
        ? { path: entry.path, file: new File(['x'], 'x', { lastModified: 5 }) }
        : entry,
    );

    const { mailboxes: sources } = await collectMailboxFiles(
      listSourceTree('archive', changed),
      mailboxes,
      [],
      [],
    );

    expect(sources[0]).toMatchObject({ size: 1, lastModified: 5 });
  });

  it('returns a failing source for a mailbox missing from the tree', async () => {
    const files = corpusFiles();
    const {
      scan: { mailboxes },
    } = await detectArchive(listSourceTree('archive', files));
    const missing = elementAt(mailboxes, 1);
    const remaining = files.filter(({ path }) => path !== missing.path);

    const { mailboxes: sources } = await collectMailboxFiles(
      listSourceTree('archive', remaining),
      mailboxes,
      [],
      [],
    );

    expect(sources.map(({ path }) => path)).toEqual(
      mailboxes.map(({ path }) => path),
    );
    expect(sources[1]).toMatchObject({
      format: missing.format,
      folderPath: missing.folderPath,
      size: missing.size,
      lastModified: missing.lastModified,
    });
    await expect(elementAt(sources, 1).blob()).rejects.toThrow(
      'File is no longer in the folder',
    );
    await expect(elementAt(sources, 0).blob()).resolves.toBeDefined();
  });

  it('passes an unreadable entry on as a failing source', async () => {
    const files = corpusFiles();
    const {
      scan: { mailboxes },
    } = await detectArchive(listSourceTree('archive', files));
    const unreadable = files.map((entry) =>
      entry.path === elementAt(mailboxes, 2).path
        ? { path: entry.path, file: null }
        : entry,
    );

    const { mailboxes: sources } = await collectMailboxFiles(
      listSourceTree('archive', unreadable),
      mailboxes,
      [],
      [],
    );

    await expect(elementAt(sources, 2).blob()).rejects.toThrow(
      'File could not be read',
    );
  });

  describe('the tree walk', () => {
    it('sees an entry the scan could not read', async () => {
      const files = corpusFiles();
      const {
        scan: { mailboxes },
      } = await detectArchive(listSourceTree('archive', files));
      const unreadable = files.map((entry) =>
        entry.path === elementAt(mailboxes, 2).path
          ? { path: entry.path, file: null }
          : entry,
      );
      const tree = listSourceTree('archive', unreadable);
      const { scan } = await detectArchive(tree);

      const { walk } = await collectMailboxFiles(
        tree,
        scan.mailboxes,
        scan.unreadablePaths,
        scan.unlistedPaths,
      );

      expect(scan.mailboxes).toHaveLength(2);
      expect(walk.isUnreadable(elementAt(mailboxes, 2).path)).toBe(true);
    });

    it('tells an unreadable path from one that is merely present', async () => {
      const files = corpusFiles();
      const tree = listSourceTree('archive', files);
      const {
        scan: { mailboxes },
      } = await detectArchive(tree);
      const unreadablePath = elementAt(mailboxes, 2).path;

      const { walk } = await collectMailboxFiles(
        tree,
        mailboxes,
        [unreadablePath],
        [],
      );

      expect(walk.isUnreadable(unreadablePath)).toBe(true);
      expect(walk.isUnreadable(elementAt(mailboxes, 0).path)).toBe(false);
    });

    it('knows the folders whose listing failed', async () => {
      const tree = listSourceTree('archive', corpusFiles(), ['Mail/Broken']);

      const { walk } = await collectMailboxFiles(tree, [], [], []);

      expect(walk.isUnlisted('Mail/Broken/inbox')).toBe(true);
      expect(walk.isUnlisted('Mail/Broken/Deep/inbox')).toBe(true);
      expect(walk.isUnlisted('Mail/BrokenToo/inbox')).toBe(false);
      expect(walk.isUnlisted('Mail/inbox')).toBe(false);
    });

    it('also knows the folders the scan could not list', async () => {
      const tree = listSourceTree('archive', corpusFiles());

      const { walk } = await collectMailboxFiles(tree, [], [], ['Mail/Broken']);

      expect(walk.isUnlisted('Mail/Broken/Deep/inbox')).toBe(true);
      expect(walk.isUnlisted('Mail/BrokenToo/inbox')).toBe(false);
    });
  });
});
