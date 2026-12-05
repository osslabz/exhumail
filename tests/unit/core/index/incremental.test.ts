import type { Database } from '@sqlite.org/sqlite-wasm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MessageParseError } from '../../../../src/core/errors';
import { elementAt } from '../../../../src/core/indexedAccess';
import { mboxReader } from '../../../../src/core/readers/mbox/mboxReader';
import { indexArchive } from '../../../../src/core/index/indexer';
import { readIndexReport } from '../../../../src/core/index/indexReport';
import type { TreeWalk } from '../../../../src/core/archive/scanCoverage';
import type {
  IndexProgress,
  MailboxFile,
} from '../../../../src/core/index/types';
import { parseMessage } from '../../../../src/core/parse/parseMessage';
import type { MailboxReader } from '../../../../src/core/readers/types';
import { utf8 } from '../../../../scripts/fixtures/mboxCases';
import {
  corpusMessage,
  formatsWithReader,
  mbox,
  memoryMailboxFile,
  testDeps,
} from '../../helpers/corpusMessage';
import { defined } from '../../helpers/defined';
import { failingOnRead } from '../../helpers/failingOnRead';
import {
  initTestSqlite,
  openPreparedDatabase,
  openTestDatabase,
} from '../../helpers/indexTestDb';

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
    summary.mailboxes.map(({ path, outcome }) => ({ path, outcome }));
  const names = (...list: string[]) => list.map((name) => simple(name));
  const abortAfterTwo = () => {
    const controller = new AbortController();
    return {
      signal: controller.signal,
      onProgress: ({ total }: { total: { messages: number } }) => {
        if (total.messages === 2) controller.abort();
      },
    };
  };

  it('skips an unchanged source', async () => {
    let parses = 0;
    const deps = testDeps(db, {
      parse: (bytes) => {
        parses += 1;
        return parseMessage(bytes);
      },
    });
    const source = memoryMailboxFile(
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
    await indexArchive([memoryMailboxFile('a.mbox', file)], testDeps(db));

    const summary = await indexArchive(
      [memoryMailboxFile('a.mbox', file, { lastModified: 2 })],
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
      [memoryMailboxFile('a.mbox', mbox(simple('a'), simple('b')))],
      testDeps(db),
    );
    await indexArchive(
      [
        memoryMailboxFile('a.mbox', mbox(simple('a'), simple('c')), {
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
      [memoryMailboxFile('a.mbox', mbox(simple('old')))],
      testDeps(db),
    );

    await indexArchive(
      [memoryMailboxFile('a.mbox', mbox(simple('new')), { lastModified: 2 })],
      testDeps(db),
    );

    expect(matchIds('fts', 'wordold')).toEqual([]);
    expect(matchIds('fts', 'wordnew')).toEqual([messageId('new')]);
    expect(count('fts_docsize')).toBe(1);
    expect(count('fts_tri_docsize')).toBe(1);
  });

  it('never hands out the id of a cleared message again', async () => {
    const a = memoryMailboxFile('a.mbox', mbox(simple('a')));
    await indexArchive(
      [a, memoryMailboxFile('b.mbox', mbox(simple('b')))],
      testDeps(db),
    );
    const idOfB = defined(messageId('b'), 'an id for message b');

    await indexArchive(
      [a, memoryMailboxFile('b.mbox', mbox(simple('c')), { lastModified: 2 })],
      testDeps(db),
    );

    expect(messageId('c')).toBeGreaterThan(idOfB);
  });

  it('re-reads an incomplete source', async () => {
    const source = memoryMailboxFile('a.mbox', mbox(simple('a'), simple('b')));
    await indexArchive([source], testDeps(db));
    db.exec(`UPDATE source SET indexed_complete = 0`);

    const summary = await indexArchive([source], testDeps(db));

    expect(outcomes(summary)).toEqual([{ path: 'a.mbox', outcome: 'indexed' }]);
    expect(count('message_location')).toBe(2);
    expect(db.selectValue(`SELECT indexed_complete FROM source`)).toBe(1);
  });

  it('removes a source that disappeared', async () => {
    const shared = simple('shared');
    const first = memoryMailboxFile('s1.mbox', mbox(simple('one'), shared));
    const second = memoryMailboxFile('s2.mbox', mbox(simple('two'), shared));
    await indexArchive([first, second], testDeps(db));
    const idOfTwo = messageId('two');

    const summary = await indexArchive([first], testDeps(db));

    expect(outcomes(summary)).toEqual([
      { path: 's1.mbox', outcome: 'unchanged' },
      { path: 's2.mbox', outcome: 'removed' },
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
      [memoryMailboxFile('a.mbox', mbox(simple('a')))],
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
    const other = memoryMailboxFile('b.mbox', mbox(simple('b')));
    await indexArchive(
      [memoryMailboxFile('a.mbox', mbox(simple('a'))), other],
      testDeps(db),
    );
    const idOfB = messageId('b');

    await indexArchive(
      [
        memoryMailboxFile('a.mbox', mbox(simple('c')), { lastModified: 2 }),
        other,
      ],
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
      [memoryMailboxFile('a.mbox', mbox(simple('a')))],
      testDeps(db, { formats: formatsWithReader(reader) }),
    );
    expect(count('index_issue')).toBe(1);

    await indexArchive([], testDeps(db));

    expect(count('index_issue')).toBe(0);
  });

  it('counts only read sources in the totals', async () => {
    const unchanged = memoryMailboxFile('a.mbox', mbox(simple('a')));
    const changing = mbox(simple('b'));
    await indexArchive(
      [unchanged, memoryMailboxFile('b.mbox', changing)],
      testDeps(db),
    );
    const totals: { bytesTotal: number; mailboxesTotal: number }[] = [];

    await indexArchive(
      [unchanged, memoryMailboxFile('b.mbox', changing, { lastModified: 2 })],
      testDeps(db),
      { onProgress: ({ total }) => totals.push(total) },
    );

    expect(totals.length).toBeGreaterThan(0);
    for (const total of totals) {
      expect(total).toMatchObject({
        bytesTotal: changing.length,
        mailboxesTotal: 1,
      });
    }
  });

  describe('archive progress', () => {
    const cancelAfterTwo = async (source: MailboxFile) => {
      await indexArchive([source], testDeps(db), {
        batchSize: 2,
        ...abortAfterTwo(),
      });
    };

    it('continues a mailbox that a cancelled run left unfinished', async () => {
      const six = mbox(...names(...'abcdef'));
      await cancelAfterTwo(memoryMailboxFile('a.mbox', six));
      const events: IndexProgress[] = [];

      await indexArchive([memoryMailboxFile('a.mbox', six)], testDeps(db), {
        batchSize: 2,
        onProgress: (progress) => events.push(progress),
      });

      expect(events[0]?.archive.messages).toBe(2);
      expect(events[0]?.archive.bytesRead).toBeGreaterThan(0);
      expect(events.at(-1)?.archive).toMatchObject({
        messages: 6,
        bytesRead: six.length,
        mailboxesDone: 1,
        mailboxesTotal: 1,
      });
    });

    it('never lowers the archive counts while an unfinished mailbox is read again', async () => {
      const six = mbox(...names(...'abcdef'));
      await cancelAfterTwo(memoryMailboxFile('b.mbox', six));
      const events: IndexProgress[] = [];

      await indexArchive(
        [
          memoryMailboxFile('a.mbox', mbox(simple('x'))),
          memoryMailboxFile('b.mbox', six),
        ],
        testDeps(db),
        { batchSize: 1, onProgress: (progress) => events.push(progress) },
      );

      expect(events.map(({ mailbox }) => mailbox?.path)).toContain('b.mbox');
      const steps = events
        .slice(1)
        .map((event, i) => [elementAt(events, i), event] as const);
      for (const [before, after] of steps) {
        expect(after.archive.messages).toBeGreaterThanOrEqual(
          before.archive.messages,
        );
        expect(after.archive.bytesRead).toBeGreaterThanOrEqual(
          before.archive.bytesRead,
        );
      }
    });

    it('counts what an unfinished mailbox holds before the run reaches it', async () => {
      const six = mbox(...names(...'abcdef'));
      await cancelAfterTwo(memoryMailboxFile('b.mbox', six));
      const events: IndexProgress[] = [];

      await indexArchive(
        [
          memoryMailboxFile('a.mbox', mbox(simple('x'))),
          memoryMailboxFile('b.mbox', six),
        ],
        testDeps(db),
        { onProgress: (progress) => events.push(progress) },
      );

      expect(events[0]?.mailbox?.path).toBe('a.mbox');
      expect(events[0]?.archive).toMatchObject({
        messages: 2,
        mailboxesDone: 0,
        mailboxesTotal: 2,
      });
      expect(events[0]?.archive.bytesRead).toBeGreaterThan(0);
    });

    it('never counts more bytes than an unfinished mailbox holds', async () => {
      await cancelAfterTwo(
        memoryMailboxFile('a.mbox', mbox(...names(...'abcdef'))),
      );
      const shorter = utf8('0123456789');
      const events: IndexProgress[] = [];

      await indexArchive(
        [memoryMailboxFile('a.mbox', shorter, { lastModified: 2 })],
        testDeps(db),
        { onProgress: (progress) => events.push(progress) },
      );

      expect(events[0]?.archive).toMatchObject({
        bytesRead: shorter.length,
        bytesTotal: shorter.length,
      });
    });

    it('counts an unchanged mailbox as done with its messages', async () => {
      const unchanged = mbox(simple('a'));
      const changing = mbox(simple('b'));
      await indexArchive(
        [
          memoryMailboxFile('a.mbox', unchanged),
          memoryMailboxFile('b.mbox', changing),
        ],
        testDeps(db),
      );
      const events: IndexProgress[] = [];

      await indexArchive(
        [
          memoryMailboxFile('a.mbox', unchanged),
          memoryMailboxFile('b.mbox', changing, { lastModified: 2 }),
        ],
        testDeps(db),
        { onProgress: (progress) => events.push(progress) },
      );

      expect(events.length).toBeGreaterThan(0);
      for (const { archive } of events) {
        expect(archive).toMatchObject({
          mailboxesTotal: 2,
          bytesTotal: unchanged.length + changing.length,
        });
      }
      expect(events[0]?.archive).toMatchObject({
        mailboxesDone: 1,
        messages: 1,
        bytesRead: unchanged.length,
      });
    });

    it('counts a changed mailbox from zero', async () => {
      const file = mbox(...names('a', 'b'));
      await indexArchive([memoryMailboxFile('a.mbox', file)], testDeps(db));
      const events: IndexProgress[] = [];

      await indexArchive(
        [memoryMailboxFile('a.mbox', file, { lastModified: 2 })],
        testDeps(db),
        { onProgress: (progress) => events.push(progress) },
      );

      expect(events[0]?.archive.messages).toBe(0);
    });
  });

  describe('a message shared by two sources', () => {
    const shared = simple('shared');

    it.each([
      { name: 'stays in the changed source', changed: [shared, simple('x')] },
      { name: 'leaves the changed source', changed: [simple('x')] },
    ])('survives a re-read when it $name', async ({ changed }) => {
      const other = memoryMailboxFile('b.mbox', mbox(shared));
      await indexArchive(
        [memoryMailboxFile('a.mbox', mbox(shared, simple('y'))), other],
        testDeps(db),
      );
      const id = messageId('shared');

      await indexArchive(
        [
          memoryMailboxFile('a.mbox', mbox(...changed), { lastModified: 2 }),
          other,
        ],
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
      const source = memoryMailboxFile(
        'a.mbox',
        mbox(simple('a'), simple('b')),
      );
      await indexArchive([source], testDeps(db));
      const ids = [messageId('a'), messageId('b')];

      const summary = await indexArchive([], testDeps(db), {
        walk: walkOf({ unreadable: ['a.mbox'] }),
      });

      expect(summary.mailboxes).toEqual([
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
          memoryMailboxFile('Mail/Sub/a.mbox', mbox(simple('a'))),
          memoryMailboxFile('Mail/Sub/Deep/b.mbox', mbox(simple('b'))),
          memoryMailboxFile('Mail/other.mbox', mbox(simple('c'))),
        ],
        testDeps(db),
      );

      const summary = await indexArchive([], testDeps(db), {
        walk: walkOf({ unlistedDirectories: ['Mail/Sub'] }),
      });

      expect(outcomes(summary)).toEqual([
        { path: 'Mail/Sub/Deep/b.mbox', outcome: 'failed' },
        { path: 'Mail/Sub/a.mbox', outcome: 'failed' },
        { path: 'Mail/other.mbox', outcome: 'removed' },
      ]);
      expect(elementAt(summary.mailboxes, 0).readError).toBe(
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
          memoryMailboxFile('a.mbox', mbox(simple('a'))),
          memoryMailboxFile('b.mbox', mbox(simple('b'))),
        ],
        testDeps(db),
      );

      const summary = await indexArchive([], testDeps(db), {
        walk: walkOf({ unreadable: ['a.mbox'] }),
      });

      expect(outcomes(summary)).toEqual([
        { path: 'a.mbox', outcome: 'failed' },
        { path: 'b.mbox', outcome: 'removed' },
      ]);
      expect(matchIds('fts', 'wordb')).toEqual([]);
      expect(matchIds('fts', 'worda')).toHaveLength(1);
    });

    it('leaves unverified sources out of bytesTotal', async () => {
      await indexArchive(
        [memoryMailboxFile('a.mbox', mbox(simple('a')))],
        testDeps(db),
      );
      const totals: number[] = [];

      await indexArchive(
        [memoryMailboxFile('b.mbox', utf8('0123456789'))],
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
        [memoryMailboxFile('a.mbox', mbox(simple('a')))],
        testDeps(db),
      );
      const sourceTotals: number[] = [];

      await indexArchive([], testDeps(db), {
        walk: walkOf({ unreadable: ['a.mbox'] }),
        onProgress: ({ mailbox }) => {
          if (mailbox) sourceTotals.push(mailbox.bytesTotal);
        },
      });

      expect(sourceTotals).not.toEqual([]);
      expect(sourceTotals.every((total) => total === 0)).toBe(true);
    });

    it('removes a stored mailbox that no longer sniffs', async () => {
      await indexArchive(
        [memoryMailboxFile('Trash', new Uint8Array(0))],
        testDeps(db),
      );
      expect(readIndexReport(db).mailboxes).toHaveLength(1);

      const summary = await indexArchive([], testDeps(db), {
        walk: walkOf(),
      });

      expect(outcomes(summary)).toEqual([
        { path: 'Trash', outcome: 'removed' },
      ]);
      expect(readIndexReport(db).mailboxes).toEqual([]);
    });

    it('drops the read error once the unchanged file can be read again', async () => {
      const source = memoryMailboxFile('a.mbox', mbox(simple('a')));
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

  describe('a source that cannot be opened', () => {
    const unopenable = (source: MailboxFile): MailboxFile => ({
      ...source,
      lastModified: 2,
      blob: () => Promise.reject(new DOMException('gone', 'NotFoundError')),
    });

    it('keeps the stored data of a changed source', async () => {
      const source = memoryMailboxFile(
        'a.mbox',
        mbox(simple('a'), simple('b')),
      );
      await indexArchive([source], testDeps(db));
      const ids = [messageId('a'), messageId('b')];

      const summary = await indexArchive([unopenable(source)], testDeps(db));

      expect(summary.mailboxes[0]).toMatchObject({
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
        [unopenable(memoryMailboxFile('a.mbox', utf8('x')))],
        testDeps(db),
      );

      expect(elementAt(summary.mailboxes, 0).outcome).toBe('failed');
      expect(count('message')).toBe(0);
      expect(db.selectValue(`SELECT indexed_complete FROM source`)).toBe(0);
      expect(count('index_issue')).toBe(1);
    });

    it('shows one issue however often it fails', async () => {
      const source = memoryMailboxFile('a.mbox', mbox(simple('a')));
      await indexArchive([source], testDeps(db));

      await indexArchive([unopenable(source)], testDeps(db));
      await indexArchive([unopenable(source)], testDeps(db));

      expect(count('index_issue')).toBe(1);
    });

    it('is read again once it opens', async () => {
      const source = memoryMailboxFile('a.mbox', mbox(simple('a')));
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

  describe('a changed source', () => {
    const countingDeps = () => {
      const counter = { parses: 0 };
      const deps = testDeps(db, {
        parse: (bytes) => {
          counter.parses += 1;
          return parseMessage(bytes);
        },
      });
      return { counter, deps };
    };
    const countsOf = (database: Database) =>
      ['message', 'message_location', 'fts_docsize', 'fts_tri_docsize'].map(
        (table) => database.selectValue(`SELECT count(*) FROM ${table}`),
      );
    const doubleLocated = () =>
      count(
        `(SELECT message_id FROM message_location GROUP BY message_id HAVING count(*) > 1)`,
      );

    it('keeps the id of an unchanged message in a changed source', async () => {
      await indexArchive(
        [memoryMailboxFile('a.mbox', mbox(...names('a', 'b')))],
        testDeps(db),
      );
      const ids = [messageId('a'), messageId('b')];

      await indexArchive(
        [
          memoryMailboxFile('a.mbox', mbox(...names('a', 'b', 'c')), {
            lastModified: 2,
          }),
        ],
        testDeps(db),
      );

      expect([messageId('a'), messageId('b')]).toEqual(ids);
      expect(matchIds('fts', 'worda')).toEqual([ids[0]]);
      expect(count('message')).toBe(3);
    });

    it('parses only the appended message', async () => {
      const { counter, deps } = countingDeps();
      await indexArchive(
        [memoryMailboxFile('a.mbox', mbox(...names('a', 'b')))],
        deps,
      );
      counter.parses = 0;

      await indexArchive(
        [
          memoryMailboxFile('a.mbox', mbox(...names('a', 'b', 'c')), {
            lastModified: 2,
          }),
        ],
        deps,
      );

      expect(counter.parses).toBe(1);
    });

    it('deletes no FTS rows when no message left', async () => {
      await indexArchive(
        [memoryMailboxFile('a.mbox', mbox(...names('a', 'b')))],
        testDeps(db),
      );
      const docIds = (table: string) =>
        db.selectValues(`SELECT id FROM ${table} ORDER BY id`);
      const docsBefore = docIds('fts_docsize');
      const trigramDocsBefore = docIds('fts_tri_docsize');

      await indexArchive(
        [
          memoryMailboxFile('a.mbox', mbox(...names('a', 'b', 'c')), {
            lastModified: 2,
          }),
        ],
        testDeps(db),
      );

      const added = messageId('c');
      expect(docIds('fts_docsize')).toEqual([...docsBefore, added]);
      expect(docIds('fts_tri_docsize')).toEqual([...trigramDocsBefore, added]);
    });

    it('updates the flags of a re-read message', async () => {
      const withStatus = (status: string) =>
        corpusMessage({
          from: 'a@example.com',
          to: ['to-a@example.com'],
          subject: 'subject a',
          body: 'body worda',
          messageId: '<a@example.com>',
          status,
        });
      await indexArchive(
        [memoryMailboxFile('a.mbox', mbox(withStatus('0000')))],
        testDeps(db),
      );
      const id = messageId('a');
      expect(db.selectValue(`SELECT is_unread FROM message`)).toBe(1);

      await indexArchive(
        [
          memoryMailboxFile('a.mbox', mbox(withStatus('0001')), {
            lastModified: 2,
          }),
        ],
        testDeps(db),
      );

      expect(messageId('a')).toBe(id);
      expect(db.selectValue(`SELECT is_unread FROM message`)).toBe(0);
    });

    it('keeps two locations for a message twice in one file', async () => {
      await indexArchive(
        [memoryMailboxFile('a.mbox', mbox(...names('a', 'a', 'b')))],
        testDeps(db),
      );

      await indexArchive(
        [
          memoryMailboxFile('a.mbox', mbox(...names('a', 'a', 'b', 'c')), {
            lastModified: 2,
          }),
        ],
        testDeps(db),
        { batchSize: 1 },
      );

      expect(
        db.selectValue(`SELECT location_count FROM message WHERE id = ?`, [
          messageId('a'),
        ]),
      ).toBe(2);
      expect(count('message_location')).toBe(4);
    });

    describe('that is cancelled', () => {
      it('keeps the unreached old messages when cancelled mid-source', async () => {
        const six = mbox(...names(...'abcdef'));
        await indexArchive([memoryMailboxFile('a.mbox', six)], testDeps(db));

        const summary = await indexArchive(
          [memoryMailboxFile('a.mbox', six, { lastModified: 2 })],
          testDeps(db),
          { batchSize: 2, ...abortAfterTwo() },
        );

        expect(summary.status).toBe('cancelled');
        expect(count('message')).toBe(6);
        expect(count('message_location')).toBe(6);
        expect(doubleLocated()).toBe(0);
        expect(db.selectValue(`SELECT indexed_complete FROM source`)).toBe(0);
      });

      it('completes a cancelled re-index like a fresh index', async () => {
        const changed = memoryMailboxFile(
          'a.mbox',
          mbox(...names(...'abcdefg')),
          {
            lastModified: 2,
          },
        );
        await indexArchive(
          [memoryMailboxFile('a.mbox', mbox(...names(...'abcdef')))],
          testDeps(db),
        );
        await indexArchive([changed], testDeps(db), {
          batchSize: 2,
          ...abortAfterTwo(),
        });

        await indexArchive([changed], testDeps(db), { batchSize: 2 });

        const fresh = await openTestDatabase();
        try {
          await indexArchive([changed], testDeps(fresh));
          expect(countsOf(db)).toEqual(countsOf(fresh));
        } finally {
          fresh.close();
        }
        expect(db.selectValue(`SELECT indexed_complete FROM source`)).toBe(1);
      });

      it('removes a vanished source after a cancelled run', async () => {
        const first = memoryMailboxFile('s1.mbox', mbox(simple('one')));
        await indexArchive(
          [first, memoryMailboxFile('s2.mbox', mbox(simple('two')))],
          testDeps(db),
        );

        const summary = await indexArchive(
          [first, memoryMailboxFile('s3.mbox', mbox(...names('x', 'y', 'z')))],
          testDeps(db),
          { batchSize: 1, ...abortAfterTwo() },
        );

        expect(summary.status).toBe('cancelled');
        expect(outcomes(summary)).toEqual([
          { path: 's1.mbox', outcome: 'unchanged' },
          { path: 's3.mbox', outcome: 'cancelled' },
          { path: 's2.mbox', outcome: 'removed' },
        ]);
        expect(
          db.selectValue(`SELECT count(*) FROM source WHERE path = 's2.mbox'`),
        ).toBe(0);
        expect(messageId('two')).toBeUndefined();
      });

      it('resumes a cancelled first index without parsing what it stored', async () => {
        const { counter, deps } = countingDeps();
        const source = memoryMailboxFile('a.mbox', mbox(...names(...'abcd')));
        await indexArchive([source], deps, {
          batchSize: 2,
          ...abortAfterTwo(),
        });
        counter.parses = 0;

        await indexArchive([source], deps, { batchSize: 2 });

        expect(counter.parses).toBe(2);
        expect(count('message')).toBe(4);
        expect(count('message_location')).toBe(4);
      });
    });

    it('keeps the unreached old messages after a read failure', async () => {
      const original = mbox(...names(...'abcdef'));
      await indexArchive([memoryMailboxFile('a.mbox', original)], testDeps(db));
      const ids = [...'abcdef'].map(messageId);

      const summary = await indexArchive(
        [failingOnRead(original, 10, { lastModified: 2 })],
        testDeps(db),
        { chunkSize: 64, batchSize: 1 },
      );

      expect(outcomes(summary)).toEqual([
        { path: 'a.mbox', outcome: 'failed' },
      ]);
      expect([...'abcdef'].map(messageId)).toEqual(ids);
      expect(doubleLocated()).toBe(0);
    });

    describe('with a message that cannot be parsed', () => {
      const failingDeps = (database: Database) =>
        testDeps(database, {
          parse: (bytes) =>
            new TextDecoder().decode(bytes).includes('wordbad')
              ? Promise.reject(new MessageParseError('bad'))
              : parseMessage(bytes),
        });
      const issuesOf = (database: Database) =>
        database
          .selectArrays(
            `SELECT s.path, i.kind, i.byte_offset, i.detail FROM index_issue i JOIN source s ON s.id = i.source_id ORDER BY s.path, i.byte_offset`,
          )
          .filter(([, kind]) => kind === 'parse-error');
      const indexFresh = async (...sources: MailboxFile[]) => {
        const fresh = await openTestDatabase();
        try {
          await indexArchive(sources, failingDeps(fresh));
          return issuesOf(fresh);
        } finally {
          fresh.close();
        }
      };
      const misplacedIssues = (database: Database) =>
        database.selectValue(
          `SELECT count(*) FROM index_issue i
           WHERE (i.kind = 'parse-error') != EXISTS (
             SELECT 1 FROM message_location l
             WHERE l.id = i.location_id AND l.source_id = i.source_id AND l.byte_offset = i.byte_offset)`,
        );

      it.each([
        {
          name: 'after an append',
          first: ['a', 'bad'],
          changed: ['a', 'bad', 'c'],
        },
        {
          name: 'with the same bytes',
          first: ['a', 'bad'],
          changed: ['a', 'bad'],
        },
        {
          name: 'when the message moves',
          first: ['a', 'bad'],
          changed: ['x', 'a', 'bad'],
        },
        {
          name: 'when the message is twice in the file',
          first: ['a', 'bad', 'bad'],
          changed: ['bad', 'a', 'bad', 'bad'],
        },
        { name: 'when the message left', first: ['a', 'bad'], changed: ['a'] },
      ])('reports what a fresh index reports $name', async (scenario) => {
        await indexArchive(
          [memoryMailboxFile('a.mbox', mbox(...names(...scenario.first)))],
          failingDeps(db),
        );
        const changed = memoryMailboxFile(
          'a.mbox',
          mbox(...names(...scenario.changed)),
          { lastModified: 2 },
        );

        await indexArchive([changed], failingDeps(db));

        expect(issuesOf(db)).toEqual(await indexFresh(changed));
        expect(misplacedIssues(db)).toBe(0);
      });

      it.each([
        {
          name: 'moves to a source before the one it left',
          first: { a: ['x'], b: ['a', 'bad'] },
          changed: { a: ['x', 'bad'], b: ['a'] },
        },
        {
          name: 'moves to a source after the one it left',
          first: { a: ['a', 'bad'], b: ['x'] },
          changed: { a: ['a'], b: ['x', 'bad'] },
        },
        {
          name: 'is left by the first of two sources',
          first: { a: ['a', 'bad'], b: ['bad', 'x', 'bad'] },
          changed: { a: ['a'], b: ['bad', 'x', 'bad'] },
        },
      ])(
        'reports what a fresh index reports when the message $name',
        async ({ first, changed }) => {
          const sourcesOf = (files: Record<string, string[]>, mtime: number) =>
            Object.entries(files).map(([name, list]) =>
              memoryMailboxFile(`${name}.mbox`, mbox(...names(...list)), {
                lastModified: mtime,
              }),
            );
          await indexArchive(sourcesOf(first, 1), failingDeps(db));
          const after = sourcesOf(changed, 2);

          await indexArchive(after, failingDeps(db));

          expect(issuesOf(db)).toEqual(await indexFresh(...after));
          expect(misplacedIssues(db)).toBe(0);
        },
      );

      it('keeps the issue of an unreached message when cancelled', async () => {
        const file = mbox(...names('a', 'b', 'bad', 'd'));
        await indexArchive(
          [memoryMailboxFile('a.mbox', file)],
          failingDeps(db),
        );
        const changed = memoryMailboxFile('a.mbox', file, { lastModified: 2 });
        const controller = new AbortController();
        await indexArchive([changed], failingDeps(db), {
          batchSize: 1,
          signal: controller.signal,
          onProgress: ({ total }) => {
            if (total.messages === 1) controller.abort();
          },
        });
        expect(issuesOf(db)).toHaveLength(1);

        await indexArchive([changed], failingDeps(db));

        expect(issuesOf(db)).toEqual(await indexFresh(changed));
        expect(misplacedIssues(db)).toBe(0);
      });

      it('keeps the issue when a cancelled re-index stored it at an old offset', async () => {
        await indexArchive(
          [memoryMailboxFile('a.mbox', mbox(...names('a', 'b')))],
          failingDeps(db),
        );
        const changed = memoryMailboxFile(
          'a.mbox',
          mbox(...names('bad', 'c')),
          {
            lastModified: 2,
          },
        );
        const controller = new AbortController();
        await indexArchive([changed], failingDeps(db), {
          batchSize: 1,
          signal: controller.signal,
          onProgress: ({ total }) => {
            if (total.messages === 1) controller.abort();
          },
        });

        await indexArchive([changed], failingDeps(db));

        const fresh = await indexFresh(changed);
        expect(fresh).toHaveLength(1);
        expect(issuesOf(db)).toEqual(fresh);
        expect(misplacedIssues(db)).toBe(0);
      });
    });

    it('keeps the unreached messages of a failed source when a new source follows', async () => {
      const original = mbox(...names(...'abcdef'));
      await indexArchive([memoryMailboxFile('a.mbox', original)], testDeps(db));
      const ids = [...'abcdef'].map(messageId);

      await indexArchive(
        [
          failingOnRead(original, 10, { lastModified: 2 }),
          memoryMailboxFile('b.mbox', mbox(...names('f', 'z'))),
        ],
        testDeps(db),
        { chunkSize: 64, batchSize: 1 },
      );

      expect([...'abcdef'].map(messageId)).toEqual(ids);
      expect(
        db.selectValue(
          `SELECT count(*) FROM message_location l JOIN source s ON s.id = l.source_id WHERE s.path = 'a.mbox'`,
        ),
      ).toBe(6);
    });

    it('keeps the message ids of a renamed source and parses nothing', async () => {
      const { counter, deps } = countingDeps();
      const file = mbox(...names('a', 'b'));
      await indexArchive([memoryMailboxFile('a.mbox', file)], deps);
      const ids = [messageId('a'), messageId('b')];
      counter.parses = 0;

      const summary = await indexArchive(
        [memoryMailboxFile('b.mbox', file)],
        deps,
      );

      expect([messageId('a'), messageId('b')]).toEqual(ids);
      expect(counter.parses).toBe(0);
      expect(outcomes(summary)).toEqual([
        { path: 'b.mbox', outcome: 'indexed' },
        { path: 'a.mbox', outcome: 'removed' },
      ]);
      expect(count('message_location')).toBe(2);
    });

    it('keeps the old messages when the disk fills mid-source', async () => {
      const sqlite3 = await initTestSqlite();
      const open = () => openPreparedDatabase(sqlite3);
      const pagesOf = (database: Database) =>
        database.selectValue('PRAGMA page_count') as number;
      const large = (name: string) =>
        corpusMessage({
          from: `${name}@example.com`,
          to: [`to-${name}@example.com`],
          subject: `subject ${name}`,
          body: Array.from({ length: 3000 }, (_, i) => `${name}${i}`).join(' '),
          messageId: `<${name}@example.com>`,
        });
      const original = mbox(...['a', 'b', 'c', 'd', 'e', 'f'].map(large));
      const changed = memoryMailboxFile(
        'a.mbox',
        mbox(...['a', 'g', 'h', 'b', 'c', 'd', 'e', 'f'].map(large)),
        { lastModified: 2 },
      );
      const messageIdIn = (database: Database, name: string) =>
        database.selectValue(`SELECT id FROM message WHERE message_id = ?`, [
          `<${name}@example.com>`,
        ]);
      const pagesPerMessage = async () => {
        const reference = open();
        try {
          await indexArchive(
            [memoryMailboxFile('a.mbox', original)],
            testDeps(reference),
          );
          const before = pagesOf(reference);
          await indexArchive([changed], testDeps(reference));
          return (pagesOf(reference) - before) / 2;
        } finally {
          reference.close();
        }
      };
      const perMessage = await pagesPerMessage();
      const database = open();
      const warn = sqlite3.config.warn;
      const warnings: string[] = [];
      sqlite3.config.warn = (...args: unknown[]) => {
        warnings.push(args.join(' '));
      };
      try {
        await indexArchive(
          [memoryMailboxFile('a.mbox', original)],
          testDeps(database),
        );
        const ids = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) =>
          messageIdIn(database, name),
        );
        database.exec(
          `PRAGMA max_page_count = ${pagesOf(database) + Math.ceil(perMessage * 1.5)}`,
        );

        const failure: unknown = await indexArchive(
          [changed],
          testDeps(database),
          { batchSize: 1 },
        ).then(
          () => undefined,
          (error: unknown) => error,
        );

        expect(failure).toMatchObject({ name: 'SQLite3Error' });
        expect((failure as { resultCode: number }).resultCode & 0xff).toBe(
          sqlite3.capi.SQLITE_FULL,
        );
        expect(warnings).toEqual([
          'sqlite3_step() rc= 13 SQLITE_FULL SQL = INSERT INTO message_location(message_id, source_id, byte_offset, byte_len, flags) VALUES (?, ?, ?, ?, ?) RETURNING id',
        ]);
        expect(messageIdIn(database, 'g')).toBeDefined();
        expect(messageIdIn(database, 'h')).toBeUndefined();
        expect(
          ['a', 'b', 'c', 'd', 'e', 'f'].map((name) =>
            messageIdIn(database, name),
          ),
        ).toEqual(ids);
        expect(
          database.selectValue(
            `SELECT count(*) FROM (SELECT 1 FROM message_location GROUP BY message_id HAVING count(*) > 1)`,
          ),
        ).toBe(0);
        expect(
          ids.map((id) =>
            database.selectValue(
              `SELECT count(*) FROM message_location WHERE message_id = ?`,
              [id],
            ),
          ),
        ).toEqual(ids.map(() => 1));

        database.exec('PRAGMA max_page_count = 1000000');
        await indexArchive([changed], testDeps(database), { batchSize: 1 });

        const fresh = open();
        try {
          await indexArchive([changed], testDeps(fresh));
          expect(countsOf(database)).toEqual(countsOf(fresh));
        } finally {
          fresh.close();
        }
      } finally {
        sqlite3.config.warn = warn;
        database.close();
      }
    });

    it('empties a mailbox that lost every message', async () => {
      await indexArchive(
        [memoryMailboxFile('a.mbox', mbox(...names('a', 'b')))],
        testDeps(db),
      );

      await indexArchive(
        [memoryMailboxFile('a.mbox', new Uint8Array(0), { lastModified: 2 })],
        testDeps(db),
      );

      expect(db.selectValue(`SELECT indexed_complete FROM source`)).toBe(1);
      for (const table of [
        'message',
        'message_location',
        'address',
        'attachment',
        'fts_docsize',
        'fts_tri_docsize',
      ]) {
        expect(count(table), table).toBe(0);
      }
    });
  });
});
