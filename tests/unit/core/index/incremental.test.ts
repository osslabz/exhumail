import type { Database } from '@sqlite.org/sqlite-wasm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mboxReader } from '../../../../src/core/readers/mbox/mboxReader';
import { indexArchive } from '../../../../src/core/index/indexer';
import { readIndexReport } from '../../../../src/core/index/indexReport';
import type { IndexSource, TreeWalk } from '../../../../src/core/index/types';
import { parseMessage } from '../../../../src/core/parse/parseMessage';
import type { MailboxReader } from '../../../../src/core/readers/types';
import { utf8 } from '../../../../scripts/fixtures/mboxCases';
import {
  corpusMessage,
  mbox,
  memorySource,
  testDeps,
} from '../../helpers/corpusMessage';
import { openTestDatabase } from '../../helpers/indexTestDb';

function simple(name: string) {
  return corpusMessage({
    from: `${name}@example.com`,
    to: [`to-${name}@example.com`],
    subject: `subject ${name}`,
    body: `body word${name}`,
    messageId: `<${name}@example.com>`,
    attachment: {
      filename: `${name}.pdf`,
      mime: 'application/pdf',
      base64: 'JVBERi0xLjQK',
    },
  });
}

describe('incremental indexing', () => {
  let db: Database;

  beforeEach(async () => {
    db = await openTestDatabase();
  });

  afterEach(() => {
    db.close();
  });

  const count = (table: string) =>
    db.selectValue(`SELECT count(*) FROM ${table}`);
  const matchIds = (table: 'fts' | 'fts_tri', expr: string) =>
    (
      db.selectValues(`SELECT rowid FROM ${table} WHERE ${table} MATCH ?`, [
        expr,
      ]) as number[]
    ).sort((a, b) => a - b);
  const messageId = (name: string) =>
    db.selectValue(`SELECT id FROM message WHERE message_id = ?`, [
      `<${name}@example.com>`,
    ]) as number | undefined;
  const outcomes = (summary: Awaited<ReturnType<typeof indexArchive>>) =>
    summary.sources.map(({ path, outcome }) => ({ path, outcome }));

  it('skips an unchanged source', async () => {
    let parses = 0;
    const deps = testDeps(db, {
      parse: (bytes) => {
        parses += 1;
        return parseMessage(bytes);
      },
    });
    const source = memorySource(
      'a.mbox',
      mbox(simple('a'), simple('b'), simple('c')),
    );
    await indexArchive([source], deps);
    parses = 0;

    const summary = await indexArchive([source], deps);

    expect(outcomes(summary)).toEqual([
      { path: 'a.mbox', outcome: 'unchanged' },
    ]);
    expect(parses).toBe(0);
    expect(count('message')).toBe(3);
    expect(count('message_location')).toBe(3);
  });

  it('re-reads a source whose mtime changed', async () => {
    const file = mbox(simple('a'), simple('b'), simple('c'));
    await indexArchive([memorySource('a.mbox', file)], testDeps(db));

    const summary = await indexArchive(
      [memorySource('a.mbox', file, { lastModified: 2 })],
      testDeps(db),
    );

    expect(outcomes(summary)).toEqual([{ path: 'a.mbox', outcome: 'indexed' }]);
    expect(count('message')).toBe(3);
    expect(count('message_location')).toBe(3);
    expect(db.selectValue(`SELECT mtime FROM source`)).toBe(2);
    expect(db.selectValue(`SELECT indexed_complete FROM source`)).toBe(1);
  });

  it('drops messages that left a changed source', async () => {
    await indexArchive(
      [memorySource('a.mbox', mbox(simple('a'), simple('b')))],
      testDeps(db),
    );
    await indexArchive(
      [
        memorySource('a.mbox', mbox(simple('a'), simple('c')), {
          lastModified: 2,
        }),
      ],
      testDeps(db),
    );

    expect(messageId('b')).toBeUndefined();
    expect(count('message')).toBe(2);
    expect(count('address')).toBe(2 * 2);
    expect(count('attachment')).toBe(2);
    expect(matchIds('fts', 'wordb')).toEqual([]);
    expect(matchIds('fts_tri', '"to-b@example.com"')).toEqual([]);
    expect(matchIds('fts', 'wordc')).toEqual([messageId('c')]);
    expect(matchIds('fts_tri', '"to-c@example.com"')).toEqual([messageId('c')]);
    expect(matchIds('fts', 'worda')).toEqual([messageId('a')]);
  });

  it('keeps no stale FTS rows when a source is replaced', async () => {
    await indexArchive(
      [memorySource('a.mbox', mbox(simple('old')))],
      testDeps(db),
    );

    await indexArchive(
      [memorySource('a.mbox', mbox(simple('new')), { lastModified: 2 })],
      testDeps(db),
    );

    expect(matchIds('fts', 'wordold')).toEqual([]);
    expect(matchIds('fts', 'wordnew')).toEqual([messageId('new')]);
    expect(count('fts_docsize')).toBe(1);
    expect(count('fts_tri_docsize')).toBe(1);
  });

  it('never hands out the id of a cleared message again', async () => {
    const a = memorySource('a.mbox', mbox(simple('a')));
    await indexArchive(
      [a, memorySource('b.mbox', mbox(simple('b')))],
      testDeps(db),
    );
    const idOfB = messageId('b');

    await indexArchive(
      [a, memorySource('b.mbox', mbox(simple('c')), { lastModified: 2 })],
      testDeps(db),
    );

    expect(messageId('c')).toBeGreaterThan(idOfB!);
  });

  it('re-reads an incomplete source', async () => {
    const source = memorySource('a.mbox', mbox(simple('a'), simple('b')));
    await indexArchive([source], testDeps(db));
    db.exec(`UPDATE source SET indexed_complete = 0`);

    const summary = await indexArchive([source], testDeps(db));

    expect(outcomes(summary)).toEqual([{ path: 'a.mbox', outcome: 'indexed' }]);
    expect(count('message_location')).toBe(2);
    expect(db.selectValue(`SELECT indexed_complete FROM source`)).toBe(1);
  });

  it('removes a source that disappeared', async () => {
    const shared = simple('shared');
    const first = memorySource('s1.mbox', mbox(simple('one'), shared));
    const second = memorySource('s2.mbox', mbox(simple('two'), shared));
    await indexArchive([first, second], testDeps(db));
    const idOfTwo = messageId('two');

    const summary = await indexArchive([first], testDeps(db));

    expect(outcomes(summary)).toEqual([
      { path: 's2.mbox', outcome: 'removed' },
      { path: 's1.mbox', outcome: 'unchanged' },
    ]);
    expect(summary.status).toBe('completed');
    expect(count('source')).toBe(1);
    expect(messageId('two')).toBeUndefined();
    expect(matchIds('fts', 'wordtwo')).toEqual([]);
    expect(matchIds('fts_tri', '"to-two@example.com"')).toEqual([]);
    expect(
      db.selectValue(`SELECT count(*) FROM address WHERE message_id = ?`, [
        idOfTwo,
      ]),
    ).toBe(0);
    expect(
      db.selectValue(`SELECT count(*) FROM attachment WHERE message_id = ?`, [
        idOfTwo,
      ]),
    ).toBe(0);
    expect(
      db.selectObjects(
        `SELECT location_count, is_deleted, is_unread, is_flagged FROM message WHERE message_id = '<shared@example.com>'`,
      ),
    ).toEqual([
      { location_count: 1, is_deleted: 0, is_unread: 0, is_flagged: 0 },
    ]);
    expect(count('message_location')).toBe(2);
  });

  it('removes everything when no source is left', async () => {
    await indexArchive(
      [memorySource('a.mbox', mbox(simple('a')))],
      testDeps(db),
    );

    const summary = await indexArchive([], testDeps(db));

    expect(outcomes(summary)).toEqual([{ path: 'a.mbox', outcome: 'removed' }]);
    for (const table of [
      'source',
      'message',
      'message_location',
      'address',
      'attachment',
      'index_issue',
      'fts_docsize',
      'fts_tri_docsize',
    ]) {
      expect(count(table), table).toBe(0);
    }
  });

  it('keeps the other sources when one changes', async () => {
    const other = memorySource('b.mbox', mbox(simple('b')));
    await indexArchive(
      [memorySource('a.mbox', mbox(simple('a'))), other],
      testDeps(db),
    );
    const idOfB = messageId('b');

    await indexArchive(
      [memorySource('a.mbox', mbox(simple('c')), { lastModified: 2 }), other],
      testDeps(db),
    );

    expect(messageId('b')).toBe(idOfB);
    expect(matchIds('fts', 'wordb')).toEqual([idOfB]);
    expect(matchIds('fts', 'worda')).toEqual([]);
    expect(count('message')).toBe(2);
  });

  it('removes index issues with their source', async () => {
    const reader: MailboxReader = {
      format: 'mbox',
      async *read(source, options) {
        options?.onAnomaly?.({ offset: 3, kind: 'missing-leading-separator' });
        yield* mboxReader.read(source, options);
      },
    };
    await indexArchive(
      [memorySource('a.mbox', mbox(simple('a')))],
      testDeps(db, { readers: { mbox: reader } }),
    );
    expect(count('index_issue')).toBe(1);

    await indexArchive([], testDeps(db));

    expect(count('index_issue')).toBe(0);
  });

  it('counts only read sources in the totals', async () => {
    const unchanged = memorySource('a.mbox', mbox(simple('a')));
    const changing = mbox(simple('b'));
    await indexArchive(
      [unchanged, memorySource('b.mbox', changing)],
      testDeps(db),
    );
    const totals: { bytesTotal: number; sourcesTotal: number }[] = [];

    await indexArchive(
      [unchanged, memorySource('b.mbox', changing, { lastModified: 2 })],
      testDeps(db),
      { onProgress: ({ total }) => totals.push(total) },
    );

    expect(totals.length).toBeGreaterThan(0);
    for (const total of totals) {
      expect(total).toMatchObject({
        bytesTotal: changing.length,
        sourcesTotal: 1,
      });
    }
  });

  describe('a message shared by two sources', () => {
    const shared = simple('shared');

    it.each([
      { name: 'stays in the changed source', changed: [shared, simple('x')] },
      { name: 'leaves the changed source', changed: [simple('x')] },
    ])('survives a re-read when it $name', async ({ changed }) => {
      const other = memorySource('b.mbox', mbox(shared));
      await indexArchive(
        [memorySource('a.mbox', mbox(shared, simple('y'))), other],
        testDeps(db),
      );
      const id = messageId('shared');

      await indexArchive(
        [memorySource('a.mbox', mbox(...changed), { lastModified: 2 }), other],
        testDeps(db),
      );

      expect(messageId('shared')).toBe(id);
      expect(matchIds('fts', 'wordshared')).toEqual([id]);
      expect(matchIds('fts_tri', '"to-shared@example.com"')).toEqual([id]);
      expect(
        db.selectValue(`SELECT location_count FROM message WHERE id = ?`, [id]),
      ).toBe(changed.includes(shared) ? 2 : 1);
      expect(matchIds('fts', 'wordy')).toEqual([]);
    });
  });

  describe('a stored source that is not among the sources', () => {
    const walkOf = ({
      unlistedDirectories = [],
      unreadable = [],
    }: {
      unlistedDirectories?: string[];
      unreadable?: string[];
    } = {}): TreeWalk => ({
      isUnreadable: (path) => unreadable.includes(path),
      isUnlisted: (path) =>
        unlistedDirectories.some((directory) =>
          path.startsWith(`${directory}/`),
        ),
    });

    it('keeps its data when the scan could not read the file', async () => {
      const source = memorySource('a.mbox', mbox(simple('a'), simple('b')));
      await indexArchive([source], testDeps(db));
      const ids = [messageId('a'), messageId('b')];

      const summary = await indexArchive([], testDeps(db), {
        walk: walkOf({ unreadable: ['a.mbox'] }),
      });

      expect(summary.sources).toEqual([
        expect.objectContaining({
          path: 'a.mbox',
          outcome: 'failed',
          readError: 'Error: File could not be read',
        }),
      ]);
      expect([messageId('a'), messageId('b')]).toEqual(ids);
      expect(matchIds('fts', 'worda')).toEqual([ids[0]]);
      expect(count('message_location')).toBe(2);
      expect(db.selectObjects(`SELECT kind FROM index_issue`)).toEqual([
        { kind: 'read-error' },
      ]);
    });

    it('keeps every source below a folder whose listing failed', async () => {
      await indexArchive(
        [
          memorySource('Mail/Sub/a.mbox', mbox(simple('a'))),
          memorySource('Mail/Sub/Deep/b.mbox', mbox(simple('b'))),
          memorySource('Mail/other.mbox', mbox(simple('c'))),
        ],
        testDeps(db),
      );

      const summary = await indexArchive([], testDeps(db), {
        walk: walkOf({ unlistedDirectories: ['Mail/Sub'] }),
      });

      expect(outcomes(summary)).toEqual([
        { path: 'Mail/other.mbox', outcome: 'removed' },
        { path: 'Mail/Sub/Deep/b.mbox', outcome: 'failed' },
        { path: 'Mail/Sub/a.mbox', outcome: 'failed' },
      ]);
      expect(summary.sources[1].readError).toBe(
        'Error: Folder could not be listed',
      );
      expect(count('message')).toBe(2);
      expect(matchIds('fts', 'worda')).toHaveLength(1);
      expect(matchIds('fts', 'wordb')).toHaveLength(1);
      expect(matchIds('fts', 'wordc')).toEqual([]);
    });

    it('clears a source that is neither unreadable nor unlisted', async () => {
      await indexArchive(
        [
          memorySource('a.mbox', mbox(simple('a'))),
          memorySource('b.mbox', mbox(simple('b'))),
        ],
        testDeps(db),
      );

      const summary = await indexArchive([], testDeps(db), {
        walk: walkOf({ unreadable: ['a.mbox'] }),
      });

      expect(outcomes(summary)).toEqual([
        { path: 'b.mbox', outcome: 'removed' },
        { path: 'a.mbox', outcome: 'failed' },
      ]);
      expect(matchIds('fts', 'wordb')).toEqual([]);
      expect(matchIds('fts', 'worda')).toHaveLength(1);
    });

    it('leaves unverified sources out of bytesTotal', async () => {
      await indexArchive(
        [memorySource('a.mbox', mbox(simple('a')))],
        testDeps(db),
      );
      const totals: number[] = [];

      await indexArchive(
        [memorySource('b.mbox', utf8('0123456789'))],
        testDeps(db),
        {
          walk: walkOf({ unreadable: ['a.mbox'] }),
          onProgress: ({ total }) => totals.push(total.bytesTotal),
        },
      );

      expect(new Set(totals)).toEqual(new Set([10]));
    });

    it('reports no negative size for an unverified source', async () => {
      await indexArchive(
        [memorySource('a.mbox', mbox(simple('a')))],
        testDeps(db),
      );
      const sourceTotals: number[] = [];

      await indexArchive([], testDeps(db), {
        walk: walkOf({ unreadable: ['a.mbox'] }),
        onProgress: ({ source }) => {
          if (source) sourceTotals.push(source.bytesTotal);
        },
      });

      expect(sourceTotals).not.toEqual([]);
      expect(sourceTotals.every((total) => total === 0)).toBe(true);
    });

    it('removes a stored mailbox that no longer sniffs', async () => {
      await indexArchive(
        [memorySource('Trash', new Uint8Array(0))],
        testDeps(db),
      );
      expect(readIndexReport(db).sources).toHaveLength(1);

      const summary = await indexArchive([], testDeps(db), {
        walk: walkOf(),
      });

      expect(outcomes(summary)).toEqual([
        { path: 'Trash', outcome: 'removed' },
      ]);
      expect(readIndexReport(db).sources).toEqual([]);
    });

    it('drops the read error once the unchanged file can be read again', async () => {
      const source = memorySource('a.mbox', mbox(simple('a')));
      await indexArchive([source], testDeps(db));
      await indexArchive([], testDeps(db), {
        walk: walkOf({ unreadable: ['a.mbox'] }),
      });
      expect(count('index_issue')).toBe(1);

      const summary = await indexArchive([source], testDeps(db), {
        walk: walkOf({ unreadable: ['a.mbox'] }),
      });

      expect(outcomes(summary)).toEqual([
        { path: 'a.mbox', outcome: 'unchanged' },
      ]);
      expect(count('index_issue')).toBe(0);
      expect(count('message_location')).toBe(1);
    });
  });

  describe('a source without a reader', () => {
    it('keeps the stored data of an existing source', async () => {
      const source = memorySource('a.mbox', mbox(simple('a')));
      await indexArchive([source], testDeps(db));
      const id = messageId('a');

      const summary = await indexArchive(
        [{ ...source, lastModified: 2 }],
        testDeps(db, { readers: {} }),
      );

      expect(summary.sources[0]).toMatchObject({
        outcome: 'failed',
        readError: 'No reader for mbox',
      });
      expect(messageId('a')).toBe(id);
      expect(matchIds('fts', 'worda')).toEqual([id]);
      expect(count('message_location')).toBe(1);
      expect(
        db.selectObjects(`SELECT mtime, indexed_complete FROM source`),
      ).toEqual([{ mtime: 1, indexed_complete: 1 }]);
      expect(db.selectObjects(`SELECT kind FROM index_issue`)).toEqual([
        { kind: 'no-reader' },
      ]);
    });
  });

  describe('a source that cannot be opened', () => {
    const unopenable = (source: IndexSource): IndexSource => ({
      ...source,
      lastModified: 2,
      blob: () => Promise.reject(new DOMException('gone', 'NotFoundError')),
    });

    it('keeps the stored data of a changed source', async () => {
      const source = memorySource('a.mbox', mbox(simple('a'), simple('b')));
      await indexArchive([source], testDeps(db));
      const ids = [messageId('a'), messageId('b')];

      const summary = await indexArchive([unopenable(source)], testDeps(db));

      expect(summary.sources[0]).toMatchObject({
        outcome: 'failed',
        readError: 'NotFoundError: gone',
      });
      expect(summary.status).toBe('completed');
      expect([messageId('a'), messageId('b')]).toEqual(ids);
      expect(matchIds('fts', 'worda')).toEqual([ids[0]]);
      expect(count('message_location')).toBe(2);
      expect(
        db.selectObjects(`SELECT mtime, indexed_complete FROM source`),
      ).toEqual([{ mtime: 1, indexed_complete: 1 }]);
      expect(db.selectObjects(`SELECT kind FROM index_issue`)).toEqual([
        { kind: 'read-error' },
      ]);
    });

    it('records a new source as failed', async () => {
      const summary = await indexArchive(
        [unopenable(memorySource('a.mbox', utf8('x')))],
        testDeps(db),
      );

      expect(summary.sources[0].outcome).toBe('failed');
      expect(count('message')).toBe(0);
      expect(db.selectValue(`SELECT indexed_complete FROM source`)).toBe(0);
      expect(count('index_issue')).toBe(1);
    });

    it('shows one issue however often it fails', async () => {
      const source = memorySource('a.mbox', mbox(simple('a')));
      await indexArchive([source], testDeps(db));

      await indexArchive([unopenable(source)], testDeps(db));
      await indexArchive([unopenable(source)], testDeps(db));

      expect(count('index_issue')).toBe(1);
    });

    it('is read again once it opens', async () => {
      const source = memorySource('a.mbox', mbox(simple('a')));
      await indexArchive([source], testDeps(db));
      await indexArchive([unopenable(source)], testDeps(db));

      const summary = await indexArchive(
        [{ ...source, lastModified: 2 }],
        testDeps(db),
      );

      expect(outcomes(summary)).toEqual([
        { path: 'a.mbox', outcome: 'indexed' },
      ]);
      expect(count('message_location')).toBe(1);
      expect(count('index_issue')).toBe(0);
    });
  });
});
