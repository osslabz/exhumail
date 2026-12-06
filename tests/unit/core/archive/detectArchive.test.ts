import { describe, expect, it } from 'vitest';
import { detectArchive } from '../../../../src/core/archive/detectArchive.ts';
import { SNIFF_BYTES } from '../../../../src/core/archive/sniff.ts';
import {
  exceedsMemoryModeLimit,
  MEMORY_MODE_LIMIT_BYTES,
} from '../../../../src/core/archive/model.ts';
import { TBB_FILE_MAGIC } from '../../../../src/core/readers/tbb/magic.ts';
import {
  listSourceTree,
  type ByteSource,
  type ListedFile,
  type SourceEntry,
  type SourceTree,
} from '../../../../src/core/source/sourceTree.ts';
import { counts } from '../../helpers/counts.ts';
import { defined } from '../../../shared/defined.ts';
import { nodeSourceTree } from '../../helpers/nodeSourceTree.ts';
import { spySource } from '../../helpers/spySource.ts';

const MBOX =
  'From a@example.org Mon Jan  1 00:00:00 2018\nSubject: x\n\nbody\n';
const TBB_MAGIC = [...TBB_FILE_MAGIC];

const listed = (path: string, content: BlobPart = MBOX): ListedFile => ({
  path,
  file: new File([content], defined(path.split('/').pop(), 'a file name'), {
    lastModified: 1,
  }),
});

const scan = async (...files: ListedFile[]) =>
  (await detectArchive(listSourceTree('root', files))).scan;

describe('detectArchive', () => {
  it('detects an mbox by content even with a dotted name', async () => {
    const { mailboxes } = await scan(listed('web.de'));
    expect(mailboxes.map((m) => [m.path, m.format])).toEqual([
      ['web.de', 'mbox'],
    ]);
  });

  it("detects a .tbb by magic regardless of the name's case", async () => {
    const { mailboxes } = await scan(
      listed('a/0C19C81E.TBB', new Uint8Array([...TBB_MAGIC, 0, 0])),
    );
    expect(mailboxes.map((m) => [m.path, m.format])).toEqual([
      ['a/0C19C81E.TBB', 'tbb'],
    ]);
  });

  it('a zero-length file with a sibling .msf is an empty mbox', async () => {
    const result = await scan(listed('Trash', ''), listed('Trash.msf', 'x'));
    expect(result.mailboxes.map((m) => [m.path, m.format, m.size])).toEqual([
      ['Trash', 'mbox', 0],
    ]);
    expect(result.counts).toMatchObject({
      files: 2,
      sniffed: 1,
      mailboxes: 1,
    });
  });

  it('a zero-length file without .msf is not a mailbox', async () => {
    const result = await scan(listed('Trash', ''));
    expect(result.mailboxes).toEqual([]);
    expect(result.counts).toMatchObject({ files: 1, sniffed: 0 });
  });

  it('finds a mailbox whatever its extension', async () => {
    const { mailboxes, counts } = await scan(
      listed('node.js'),
      listed('Inbox.bak'),
      listed('notes.txt'),
      listed('2019.zip'),
    );
    expect(mailboxes.map((m) => [m.path, m.format])).toEqual([
      ['2019.zip', 'mbox'],
      ['Inbox.bak', 'mbox'],
      ['node.js', 'mbox'],
      ['notes.txt', 'mbox'],
    ]);
    expect(counts).toMatchObject({ files: 4, sniffed: 4, mailboxes: 4 });
  });

  it('skips profile directories only beside prefs.js', async () => {
    const tbb = new Uint8Array([...TBB_MAGIC, 0]);
    const { mailboxes, counts } = await scan(
      listed('Profile/prefs.js', 'user_pref("a", 1);\n'),
      listed('Profile/cache2/entries/Inbox'),
      listed('Profile/Mail/Inbox'),
      listed('TheBat/Cache/MESSAGES.tbb', tbb),
      listed('TheBat/storage/Inbox'),
    );
    expect(mailboxes.map((m) => m.path)).toEqual([
      'Profile/Mail/Inbox',
      'TheBat/Cache/MESSAGES.tbb',
      'TheBat/storage/Inbox',
    ]);
    expect(counts.files).toBe(4);
  });

  it('skips profile directories of a profile below the picked folder', async () => {
    const { mailboxes } = await scan(
      listed('Profiles/x.default/prefs.js', 'user_pref("a", 1);\n'),
      listed('Profiles/x.default/cache2/entries/Inbox'),
      listed('Profiles/x.default/Mail/Inbox'),
    );
    expect(mailboxes.map((m) => m.path)).toEqual([
      'Profiles/x.default/Mail/Inbox',
    ]);
  });

  it('reads at most SNIFF_BYTES from the head of each file', async () => {
    const MiB = 1024 * 1024;
    const summary = spySource(
      new TextEncoder().encode(
        '// <!-- <mdb:mork:z v="1.4"/> -->\n'.padEnd(MiB, 'x'),
      ),
    );
    const mailbox = spySource(new TextEncoder().encode(MBOX.padEnd(MiB, 'x')));
    const empty = spySource(new Uint8Array(0));
    const entry = (path: string, source: ByteSource): SourceEntry => ({
      path,
      size: source.size,
      lastModified: 1,
      blob: () => Promise.resolve(source),
    });
    const tree: SourceTree = {
      rootName: 'root',
      // eslint-disable-next-line @typescript-eslint/require-await -- AsyncIterable contract
      async *entries() {
        yield entry('Inbox.msf', summary.source);
        yield entry('Inbox', mailbox.source);
        yield entry('Trash', empty.source);
      },
    };

    await detectArchive(tree);

    expect(summary.slices).toEqual([[0, SNIFF_BYTES]]);
    expect(mailbox.slices).toEqual([[0, SNIFF_BYTES]]);
    expect(empty.slices).toEqual([]);
  });

  it('a .tbi-only folder counts as index only, a folder with .tbb and .tbi does not', async () => {
    const tbb = new Uint8Array([...TBB_MAGIC, 0]);
    const { counts } = await scan(
      listed('a/MESSAGES.tbi', 'idx'),
      listed('b/MESSAGES.tbb', tbb),
      listed('b/MESSAGES.tbi', 'idx'),
    );
    expect(counts.indexOnlyFolders).toBe(1);
  });

  it('an unreadable file is counted and the scan goes on', async () => {
    const inner = listSourceTree('root', [
      listed('a'),
      listed('b'),
      listed('c'),
    ]);
    const failing: SourceTree = {
      rootName: inner.rootName,
      async *entries(options) {
        let index = 0;
        for await (const entry of inner.entries(options)) {
          yield index++ === 1
            ? {
                ...entry,
                blob: () =>
                  Promise.reject(new DOMException('gone', 'NotFoundError')),
              }
            : entry;
        }
      },
    };
    const { mailboxes, counts } = (await detectArchive(failing)).scan;
    expect(mailboxes.map((m) => m.path)).toEqual(['a', 'c']);
    expect(counts).toMatchObject({ files: 3, unreadable: 1, sniffed: 2 });
  });

  it('reports the paths it could not read', async () => {
    const inner = listSourceTree('root', [
      listed('c'),
      listed('b'),
      listed('a'),
    ]);
    const failing: SourceTree = {
      rootName: inner.rootName,
      async *entries(options) {
        for await (const entry of inner.entries(options)) {
          yield entry.path === 'c' || entry.path === 'a'
            ? {
                ...entry,
                blob: () =>
                  Promise.reject(new DOMException('gone', 'NotFoundError')),
              }
            : entry;
        }
      },
    };

    const { unreadablePaths, counts } = (await detectArchive(failing)).scan;

    expect(unreadablePaths).toEqual(['a', 'c']);
    expect(counts.unreadable).toBe(2);
  });

  it('a file whose read fails during sniffing is counted as unreadable', async () => {
    const unreadableBytes = {
      size: 10,
      slice() {
        return this;
      },
      arrayBuffer: () =>
        Promise.reject(new DOMException('gone', 'NotReadableError')),
    };
    const failing: SourceTree = {
      rootName: 'root',
      // eslint-disable-next-line @typescript-eslint/require-await -- AsyncIterable contract
      async *entries() {
        yield {
          path: 'a',
          size: 10,
          lastModified: 1,
          blob: () => Promise.resolve(unreadableBytes),
        };
      },
    };
    const { counts } = (await detectArchive(failing)).scan;
    expect(counts).toMatchObject({ files: 1, unreadable: 1, sniffed: 0 });
  });

  it('a directory whose listing fails is counted as unreadable', async () => {
    const inner = listSourceTree('root', [listed('Inbox')]);
    const failing: SourceTree = {
      rootName: 'root',
      entries(options = {}) {
        options.onUnreadableDirectory?.(
          'locked',
          new DOMException('no', 'NotAllowedError'),
        );
        return inner.entries(options);
      },
    };
    const { mailboxes, counts, unlistedPaths } = (await detectArchive(failing))
      .scan;
    expect(mailboxes).toHaveLength(1);
    expect(counts).toMatchObject({ files: 1, unreadable: 1 });
    expect(unlistedPaths).toEqual(['locked']);
  });

  it('mailboxes are sorted by path and carry their folder path', async () => {
    const { mailboxes } = await scan(
      listed('b/Inbox'),
      listed('a/Inbox.sbd/Sub'),
      listed('a/Inbox'),
    );
    expect(mailboxes.map((m) => [m.path, m.folderPath])).toEqual([
      ['a/Inbox', 'a/Inbox'],
      ['a/Inbox.sbd/Sub', 'a/Inbox/Sub'],
      ['b/Inbox', 'b/Inbox'],
    ]);
  });

  it('returns the entries of its walk', async () => {
    const { entries } = await detectArchive(
      listSourceTree('root', [listed('a/Inbox'), listed('notes', 'x')]),
    );
    expect(entries.map((e) => e.path)).toEqual(['a/Inbox', 'notes']);
  });

  it('builds the folder tree under the root name', async () => {
    const { tree } = await scan(listed('a/Inbox'));
    expect(tree.name).toBe('root');
    expect(tree.children.map((c) => c.path)).toEqual(['a']);
  });

  it('the Thunderbird-like fixture', async () => {
    const { scan: result } = await detectArchive(
      await nodeSourceTree('fixtures/thunderbird-profile'),
    );
    expect(result.mailboxes.map((m) => [m.path, m.format])).toEqual(
      [
        'ImapMail/imap.example.org/INBOX',
        'ImapMail/imap.example.org/INBOX.v20160713-49736ce7',
        'Mail/Local Folders/Inbox',
        'Mail/Local Folders/Inbox.sbd/Archiv',
        'Mail/Local Folders/Inbox.sbd/web.de',
        'Mail/Local Folders/Unsent Messages',
      ].map((path) => [path, 'mbox']),
    );
    expect(result.counts).toEqual({
      files: 19,
      sniffed: 17,
      unreadable: 0,
      mailboxes: 6,
      mailboxBytes: result.mailboxes.reduce((sum, m) => sum + m.size, 0),
      indexOnlyFolders: 0,
    });
    expect(result.counts.mailboxBytes).toBeGreaterThan(0);
  });

  it('the The Bat!-like fixture', async () => {
    const { scan: result } = await detectArchive(
      await nodeSourceTree('fixtures/thebat-mail'),
    );
    expect(result.mailboxes.map((m) => [m.format, m.folderPath])).toEqual([
      ['tbb', 'catch@example.org/Inbox'],
      ['tbb', 'info@example.org/Inbox/Kunden'],
      ['tbb', 'info@example.org/Inbox'],
    ]);
    expect(result.counts).toMatchObject({
      files: 5,
      sniffed: 5,
      unreadable: 0,
      mailboxes: 3,
      indexOnlyFolders: 1,
    });
  });

  it('the noise fixture has no mailboxes', async () => {
    const { scan: result } = await detectArchive(
      await nodeSourceTree('fixtures/no-archive'),
    );
    expect(result.mailboxes).toEqual([]);
    expect(result.counts).toEqual({
      files: 5,
      sniffed: 4,
      unreadable: 0,
      mailboxes: 0,
      mailboxBytes: 0,
      indexOnlyFolders: 0,
    });
  });
});

describe('exceedsMemoryModeLimit', () => {
  const withBytes = (mailboxBytes: number) => counts({ mailboxBytes });

  it('is false at exactly 1 GB and true one byte above', () => {
    expect(exceedsMemoryModeLimit(withBytes(MEMORY_MODE_LIMIT_BYTES))).toBe(
      false,
    );
    expect(exceedsMemoryModeLimit(withBytes(MEMORY_MODE_LIMIT_BYTES + 1))).toBe(
      true,
    );
  });
});
