import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import * as Comlink from 'comlink';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  detectArchive,
  type DetectedArchive,
} from '../../../src/core/archive/detectArchive';
import { readIndexReport } from '../../../src/core/index/indexReport';
import { elementAt } from '../../../src/core/indexedAccess';
import {
  INDEXER_VERSION,
  SCHEMA_VERSION,
} from '../../../src/core/index/schema';
import { readMessageLocations } from '../../../src/core/message/messageLocations';
import { RAW_SOURCE_LIMIT } from '../../../src/core/parse/decodeRawMessage';
import type { MessageOutcome } from '../../../src/worker/api';
import type { IndexProgress } from '../../../src/core/index/types';
import { parseMessage } from '../../../src/core/parse/parseMessage';
import { MAILBOX_FORMATS } from '../../../src/core/readers/mailboxFormats';
import { initSqliteModule } from '../../../src/worker/sqliteModule';
import {
  listSourceTree,
  type ListedFile,
  type SourceEntry,
  type SourceTree,
} from '../../../src/core/source/sourceTree';
import {
  searchMessages,
  type MessageRow,
  type SearchRequest,
} from '../../../src/core/query/searchMessages';
import { trackTransactions } from '../../../src/core/index/transaction';
import type { OpenedIndexDatabase } from '../../../src/worker/indexDatabase';
import {
  IndexSession,
  OtherArchiveOpenError,
  type IndexSessionDeps,
  type StartIndexOptions,
} from '../../../src/worker/indexSession';
import {
  relayProgress,
  type PageProgress,
} from '../../../src/worker/progressRelay.ts';
import {
  largeAttachmentMessage,
  messageBytes,
} from '../../../scripts/fixtures/mboxCases';
import { tbbFile } from '../../../scripts/fixtures/tbb';
import { corpusMessage, mbox } from '../helpers/corpusMessage';
import { defined } from '../helpers/defined';
import { buildQueryCorpus, queryCorpusMailboxes } from '../helpers/queryCorpus';
import { storeMeta } from '../helpers/indexTestDb';
import { sha256 } from '../helpers/sha256';
import { collectGarbage } from '../helpers/collectGarbage';

const silent = () => undefined;

const search: SearchRequest = {
  query: '',
  sort: 'newest',
  offset: 0,
  limit: 50,
  includeDeleted: false,
  withTotal: true,
  timeZone: 'UTC',
};

const unconfirmed: StartIndexOptions = { indexInMemoryConfirmed: false };

const INBOX = 'Mail/Local Folders/Inbox';

function listedFiles(
  mailboxes: { path: string; bytes: Uint8Array }[],
  lastModified = 1,
): ListedFile[] {
  return mailboxes.map(({ path, bytes }) => ({
    path,
    file: new File([bytes.slice()], path, { lastModified }),
  }));
}

function treeOf(mailboxes: { path: string; bytes: Uint8Array }[]) {
  return listSourceTree('archive', listedFiles(mailboxes));
}

/** Same sizes, one byte of the first message differs. */
function mailboxesWithChangedInbox() {
  return queryCorpusMailboxes().map((mailbox) => {
    if (mailbox.path !== INBOX) return mailbox;
    const bytes = mailbox.bytes.slice();
    bytes[Buffer.from(bytes).indexOf('Die Rechnung')] = 'X'.charCodeAt(0);
    return { ...mailbox, bytes };
  });
}

function idOf(
  session: IndexSession,
  query: string,
  archiveId = 'archive',
): number {
  const { rows } = session.search(archiveId, { ...search, query });
  expect(rows).toHaveLength(1);
  return elementAt(rows, 0).id;
}

function countingWalks(tree: SourceTree): {
  tree: SourceTree;
  walks: () => number;
} {
  let walks = 0;
  return {
    tree: {
      rootName: tree.rootName,
      entries(options) {
        walks++;
        return tree.entries(options);
      },
    },
    walks: () => walks,
  };
}

async function corpusScan(): Promise<{
  tree: SourceTree;
  detected: DetectedArchive;
}> {
  const tree = treeOf(queryCorpusMailboxes());
  return { tree, detected: await detectArchive(tree) };
}

/** Hands the session a corpus scan; the caller gets only weak references to the entries of its walk. */
async function useWatchedScan(
  session: IndexSession,
  prepare: (detected: DetectedArchive) => DetectedArchive = (detected) =>
    detected,
): Promise<WeakRef<SourceEntry>[]> {
  const walked: WeakRef<SourceEntry>[] = [];
  const corpus = treeOf(queryCorpusMailboxes());
  const tree: SourceTree = {
    rootName: corpus.rootName,
    async *entries(options) {
      for await (const entry of corpus.entries(options)) {
        walked.push(new WeakRef(entry));
        yield entry;
      }
    },
  };
  session.useScan(tree, prepare(await detectArchive(tree)), 'archive');
  return walked;
}

function expectCollected(walked: WeakRef<SourceEntry>[]): void {
  expect(walked).toHaveLength(queryCorpusMailboxes().length);
  expect(walked.map((entry) => entry.deref())).toEqual(
    walked.map(() => undefined),
  );
}

function exceedingMemoryLimit(detected: DetectedArchive): DetectedArchive {
  return {
    ...detected,
    scan: {
      ...detected.scan,
      counts: { ...detected.scan.counts, mailboxBytes: 1_000_000_001 },
    },
  };
}

describe('IndexSession', () => {
  let sqlite3: Sqlite3Static;
  const databases: Database[] = [];

  beforeAll(async () => {
    sqlite3 = await initSqliteModule({ print: silent, printErr: silent });
  });

  afterEach(() => {
    for (const db of databases.splice(0)) {
      if (db.isOpen()) db.close();
    }
  });

  function memoryDatabase(): OpenedIndexDatabase {
    const db = new sqlite3.oo1.DB(':memory:');
    trackTransactions(sqlite3, db);
    databases.push(db);
    return { kind: 'opened', db, storage: 'memory' };
  }

  function outdatedDatabase(meta: Record<string, string>): OpenedIndexDatabase {
    const opened = memoryDatabase();
    if (opened.kind !== 'opened') throw new Error('unreachable');
    storeMeta(opened.db, meta);
    return opened;
  }

  function newSession(
    openDatabase: IndexSessionDeps['openDatabase'] = () =>
      Promise.resolve(memoryDatabase()),
    removeDatabase: IndexSessionDeps['removeDatabase'] = () =>
      Promise.resolve({ kind: 'removed' }),
  ): IndexSession {
    return new IndexSession({
      openDatabase,
      removeDatabase,
      indexer: {
        formats: MAILBOX_FORMATS,
        parse: parseMessage,
        hash: sha256,
      },
    });
  }

  it('opens an empty index', async () => {
    await expect(newSession().open('archive')).resolves.toEqual({
      kind: 'opened',
      storage: 'memory',
      messageCount: 0,
    });
  });

  it('reports a missing index without creating one', async () => {
    const openDatabase = vi.fn<IndexSessionDeps['openDatabase']>(() =>
      Promise.resolve({ kind: 'missing' }),
    );

    await expect(
      newSession(openDatabase).open('archive', { existingOnly: true }),
    ).resolves.toEqual({ kind: 'missing' });
    expect(openDatabase).toHaveBeenCalledExactlyOnceWith('archive', {
      existingOnly: true,
    });
  });

  it('reports an index from a newer schema', async () => {
    const opened = memoryDatabase();
    if (opened.kind !== 'opened') throw new Error('unreachable');
    storeMeta(opened.db, { schema_version: String(SCHEMA_VERSION + 1) });
    const session = newSession(() => Promise.resolve(opened));

    await expect(session.open('archive')).resolves.toEqual({
      kind: 'newer-schema',
      found: SCHEMA_VERSION + 1,
      supported: SCHEMA_VERSION,
    });
    expect(opened.db.isOpen()).toBe(false);
    expect(() => session.search('archive', search)).toThrow('No index is open');
  });

  it.each<{ name: string; meta: Record<string, string> }>([
    { name: 'an older schema', meta: { schema_version: '1' } },
    {
      name: 'another indexer version',
      meta: {
        schema_version: String(SCHEMA_VERSION),
        indexer_version: String(INDEXER_VERSION + 1),
      },
    },
  ])('rebuilds an index with $name', async ({ meta }) => {
    const outdated = outdatedDatabase(meta);
    const fresh = memoryDatabase();
    const openDatabase = vi
      .fn<IndexSessionDeps['openDatabase']>()
      .mockResolvedValueOnce(outdated)
      .mockResolvedValueOnce(fresh);
    let openWhenRemoved: boolean | undefined;
    const removeDatabase = vi.fn(() => {
      openWhenRemoved = outdated.kind === 'opened' && outdated.db.isOpen();
      return Promise.resolve({ kind: 'removed' } as const);
    });
    const session = newSession(openDatabase, removeDatabase);

    await expect(session.open('archive')).resolves.toEqual({
      kind: 'opened',
      storage: 'memory',
      messageCount: 0,
    });
    expect(openWhenRemoved).toBe(false);
    expect(removeDatabase).toHaveBeenCalledExactlyOnceWith('archive');
    expect(openDatabase).toHaveBeenCalledTimes(2);
    expect(openDatabase).toHaveBeenNthCalledWith(2, 'archive', {});
    const { tree, detected } = await corpusScan();
    session.useScan(tree, detected, 'archive');
    await session.startIndex(unconfirmed, silent);
    expect(session.search('archive', search).total).toBe(7);
  });

  it('removes an outdated index and reports it missing when only an existing index may open', async () => {
    const outdated = outdatedDatabase({ schema_version: '1' });
    const openDatabase = vi
      .fn<IndexSessionDeps['openDatabase']>()
      .mockResolvedValueOnce(outdated);
    let openWhenRemoved: boolean | undefined;
    const removeDatabase = vi.fn(() => {
      openWhenRemoved = outdated.kind === 'opened' && outdated.db.isOpen();
      return Promise.resolve({ kind: 'removed' } as const);
    });
    const session = newSession(openDatabase, removeDatabase);

    await expect(
      session.open('archive', { existingOnly: true }),
    ).resolves.toEqual({ kind: 'missing' });
    expect(openWhenRemoved).toBe(false);
    expect(removeDatabase).toHaveBeenCalledExactlyOnceWith('archive');
    expect(openDatabase).toHaveBeenCalledTimes(1);
    expect(() => session.search('archive', search)).toThrow('No index is open');
  });

  it('passes a locked removal of an outdated index through', async () => {
    const openDatabase = vi
      .fn<IndexSessionDeps['openDatabase']>()
      .mockResolvedValueOnce(outdatedDatabase({ schema_version: '1' }));
    const session = newSession(openDatabase, () =>
      Promise.resolve({ kind: 'locked', reason: 'held' }),
    );

    await expect(session.open('archive')).resolves.toEqual({
      kind: 'locked',
      reason: 'held',
    });
    expect(openDatabase).toHaveBeenCalledTimes(1);
    expect(() => session.search('archive', search)).toThrow('No index is open');
  });

  it('fails when the rebuilt index is still outdated', async () => {
    const handles: OpenedIndexDatabase[] = [];
    const removeDatabase = vi.fn<IndexSessionDeps['removeDatabase']>(() =>
      Promise.resolve({ kind: 'removed' }),
    );
    const session = newSession(() => {
      const outdated = outdatedDatabase({ schema_version: '1' });
      handles.push(outdated);
      return Promise.resolve(outdated);
    }, removeDatabase);

    await expect(session.open('archive')).rejects.toThrow(
      'The index could not be rebuilt',
    );
    expect(handles).toHaveLength(2);
    expect(
      handles.map((handle) => handle.kind === 'opened' && handle.db.isOpen()),
    ).toEqual([false, false]);
    expect(removeDatabase).toHaveBeenCalledExactlyOnceWith('archive');
    expect(() => session.search('archive', search)).toThrow('No index is open');
  });

  it('passes a locked outcome through', async () => {
    const session = newSession(() =>
      Promise.resolve({ kind: 'locked', reason: 'held' }),
    );

    await expect(session.open('archive')).resolves.toEqual({
      kind: 'locked',
      reason: 'held',
    });
    expect(() => session.search('archive', search)).toThrow('No index is open');
  });

  it('rejects the calls that need an index when none is open', async () => {
    const session = newSession();
    const { tree, detected } = await corpusScan();
    session.useScan(tree, detected, 'archive');

    await expect(session.startIndex(unconfirmed, silent)).rejects.toThrow(
      'No index is open',
    );
    expect(() =>
      session.listFolders('archive', { includeDeleted: false }),
    ).toThrow('No index is open');
  });

  it('indexes the scanned folder and searches it', async () => {
    const session = newSession();
    const { tree, detected } = await corpusScan();
    await session.open('archive');
    session.useScan(tree, detected, 'archive');

    const outcome = await session.startIndex(unconfirmed, silent);

    expect(outcome).toMatchObject({
      kind: 'finished',
      summary: { status: 'completed' },
    });
    expect(session.search('archive', search).total).toBe(7);
    expect(
      session.search('archive', { ...search, limit: 2, withTotal: false })
        .total,
    ).toBeUndefined();
    expect(session.listFolders('archive', { includeDeleted: false })).toEqual([
      {
        folderPath: 'ImapMail/imap.example.com/Büro'.normalize('NFD'),
        messages: 2,
      },
      { folderPath: 'Mail/Local Folders/Inbox', messages: 3 },
      { folderPath: 'Mail/Local Folders/Inbox/Archiv', messages: 3 },
    ]);
  });

  it('reports the message count of a stored index', async () => {
    const db = await buildQueryCorpus();
    databases.push(db);
    const session = newSession(() =>
      Promise.resolve({ kind: 'opened', db, storage: 'memory' }),
    );

    await expect(session.open('archive')).resolves.toEqual({
      kind: 'opened',
      storage: 'memory',
      messageCount: 8,
    });
  });

  describe('removeIndex', () => {
    it('closes the open index before removing its database', async () => {
      let openWhenRemoved: boolean | undefined;
      const opened = memoryDatabase();
      const removeDatabase = vi.fn(() => {
        openWhenRemoved = opened.kind === 'opened' && opened.db.isOpen();
        return Promise.resolve({ kind: 'removed' } as const);
      });
      const session = newSession(() => Promise.resolve(opened), removeDatabase);
      await session.open('archive');

      await expect(session.removeIndex('archive')).resolves.toEqual({
        kind: 'removed',
      });

      expect(openWhenRemoved).toBe(false);
      expect(removeDatabase).toHaveBeenCalledTimes(1);
      expect(removeDatabase).toHaveBeenCalledWith('archive');
    });

    it('removes only after an open queued before it', async () => {
      const opened = memoryDatabase();
      let openWhenRemoved: boolean | undefined;
      const session = newSession(
        () => Promise.resolve(opened),
        () => {
          openWhenRemoved = opened.kind === 'opened' && opened.db.isOpen();
          return Promise.resolve({ kind: 'removed' });
        },
      );

      const opening = session.open('archive');
      const removal = session.removeIndex('archive');
      await opening;
      await removal;

      expect(openWhenRemoved).toBe(false);
    });

    it('forgets the folder when it removes the index', async () => {
      const session = newSession();
      const { tree, detected } = await corpusScan();
      await session.open('archive');
      session.useScan(tree, detected, 'archive');

      await session.removeIndex('archive');
      await session.open('archive');

      await expect(session.startIndex(unconfirmed, silent)).rejects.toThrow(
        'No folder has been scanned',
      );
    });

    it('passes a locked removal through', async () => {
      const session = newSession(undefined, () =>
        Promise.resolve({ kind: 'locked', reason: 'busy' }),
      );

      await expect(session.removeIndex('archive')).resolves.toEqual({
        kind: 'locked',
        reason: 'busy',
      });
    });
  });

  it('needs a scan before indexing', async () => {
    const session = newSession();
    await session.open('archive');

    await expect(session.startIndex(unconfirmed, silent)).rejects.toThrow(
      'No folder has been scanned',
    );
  });

  it('does not index a scan made before the last open into another archive', async () => {
    const session = newSession();
    const { tree, detected } = await corpusScan();
    session.useScan(tree, detected, 'a');
    await session.open('a');
    await session.startIndex(unconfirmed, silent);
    await session.open('b');

    await expect(session.startIndex(unconfirmed, silent)).rejects.toThrow(
      'No folder has been scanned',
    );
    expect(session.search('b', search).total).toBe(0);
  });

  it('uses a scan made after the open', async () => {
    const session = newSession();
    const { tree, detected } = await corpusScan();
    await session.open('a');
    session.useScan(tree, detected, 'a');

    await expect(
      session.startIndex(unconfirmed, silent),
    ).resolves.toMatchObject({ kind: 'finished' });
  });

  it('asks before indexing a large archive in memory', async () => {
    const session = newSession();
    const { tree, detected } = await corpusScan();
    await session.open('archive');
    session.useScan(tree, exceedingMemoryLimit(detected), 'archive');

    await expect(session.startIndex(unconfirmed, silent)).resolves.toEqual({
      kind: 'needs-memory-confirmation',
      mailboxBytes: 1_000_000_001,
    });
    expect(session.search('archive', search).total).toBe(0);
    await expect(
      session.startIndex(
        { ...unconfirmed, indexInMemoryConfirmed: true },
        silent,
      ),
    ).resolves.toMatchObject({ kind: 'finished' });
  });

  it('indexes a large archive on disk without asking', async () => {
    const session = newSession(() =>
      Promise.resolve({ ...memoryDatabase(), storage: 'opfs-sahpool' }),
    );
    const { tree, detected } = await corpusScan();
    await session.open('archive');
    session.useScan(tree, exceedingMemoryLimit(detected), 'archive');

    await expect(
      session.startIndex(unconfirmed, silent),
    ).resolves.toMatchObject({ kind: 'finished' });
  });

  it('reports already-running for a second start', async () => {
    const session = newSession();
    const { tree, detected } = await corpusScan();
    await session.open('archive');
    session.useScan(tree, detected, 'archive');

    const first = session.startIndex(unconfirmed, silent);
    const second = session.startIndex(unconfirmed, silent);

    await expect(second).resolves.toEqual({ kind: 'already-running' });
    await expect(first).resolves.toMatchObject({ kind: 'finished' });
    await expect(
      session.startIndex(unconfirmed, silent),
    ).resolves.toMatchObject({ kind: 'finished' });
  });

  it('cancelIndex stops the run and resolves after it', async () => {
    const session = newSession();
    const { tree, detected } = await corpusScan();
    await session.open('archive');
    session.useScan(tree, detected, 'archive');
    const settled: string[] = [];
    let cancelled: Promise<void> | undefined;

    const started = session
      .startIndex(unconfirmed, () => {
        cancelled ??= session.cancelIndex().then(() => {
          settled.push('cancelIndex');
        });
      })
      .then((outcome) => {
        settled.push('startIndex');
        return outcome;
      });
    const outcome = await started;
    await cancelled;

    expect(outcome).toMatchObject({
      kind: 'finished',
      summary: { status: 'cancelled' },
    });
    expect(settled).toEqual(['startIndex', 'cancelIndex']);
  });

  it('cancelIndex resolves at once when nothing runs', async () => {
    await expect(newSession().cancelIndex()).resolves.toBeUndefined();
  });

  it('search during indexing sees committed batches', async () => {
    const session = newSession();
    const { tree, detected } = await corpusScan();
    await session.open('archive');
    session.useScan(tree, detected, 'archive');
    const totals: number[] = [];

    await session.startIndex(unconfirmed, ({ total }: IndexProgress) => {
      if (total.mailboxesDone === 0) return;
      totals.push(session.search('archive', search).total ?? -1);
    });

    expect(totals.length).toBeGreaterThan(0);
    expect(totals[0]).toBeGreaterThan(0);
    expect(totals.every((total) => total >= 0 && total <= 7)).toBe(true);
    expect(session.search('archive', search).total).toBe(7);
  });

  describe('paging from a hit list', () => {
    const firstPage: SearchRequest = { ...search, limit: 2 };
    const page = (offset: number): SearchRequest => ({
      ...firstPage,
      offset,
      withTotal: false,
    });
    const ids = (rows: MessageRow[]) => rows.map(({ id }) => id);

    async function indexedCorpus(): Promise<{
      session: IndexSession;
      db: Database;
    }> {
      const opened = memoryDatabase();
      if (opened.kind !== 'opened') throw new Error('unreachable');
      const session = newSession(() => Promise.resolve(opened));
      const { tree, detected } = await corpusScan();
      await session.open('archive');
      session.useScan(tree, detected, 'archive');
      await session.startIndex(unconfirmed, silent);
      return { session, db: opened.db };
    }

    /** Starts a query generation and builds its hit list; returns the ids at offset 4 in that list. */
    function buildList(
      session: IndexSession,
      db: Database,
      archiveId = 'archive',
    ): number[] {
      session.search(archiveId, firstPage);
      session.search(archiveId, page(2));
      return ids(searchMessages(db, page(4)).rows);
    }

    it('serves later pages of a query from the hit list it built', async () => {
      const { session, db } = await indexedCorpus();
      const listed = buildList(session, db);

      db.exec('UPDATE message SET date = NULL');
      const fresh = searchMessages(db, page(4)).rows;

      expect(ids(fresh)).not.toEqual(listed);
      expect(ids(session.search('archive', page(4)).rows)).toEqual(listed);
      session.search('archive', firstPage);
      expect(session.search('archive', page(4)).rows).toEqual(fresh);
    });

    it.each([
      ['the index closes', (session: IndexSession) => session.close()],
      [
        'the index is removed',
        (session: IndexSession) => session.removeIndex('a'),
      ],
      ['another archive opens', () => Promise.resolve()],
    ] as const)('drops the hit list when %s', async (_, closing) => {
      const corpus = memoryDatabase();
      if (corpus.kind !== 'opened') throw new Error('unreachable');
      const undated = await buildQueryCorpus();
      databases.push(undated);
      undated.exec('UPDATE message SET date = NULL');
      const queue: OpenedIndexDatabase[] = [
        corpus,
        { kind: 'opened', db: undated, storage: 'memory' },
      ];
      const session = newSession(() =>
        Promise.resolve(defined(queue.shift(), 'a queued database')),
      );
      const { tree, detected } = await corpusScan();
      await session.open('a');
      session.useScan(tree, detected, 'a');
      await session.startIndex(unconfirmed, silent);
      const listed = buildList(session, corpus.db, 'a');

      await closing(session);
      await session.open('b');
      const fresh = searchMessages(undated, page(4)).rows;

      expect(ids(fresh)).not.toEqual(listed);
      expect(session.search('b', page(4)).rows).toEqual(fresh);
    });

    it.each([
      ['query', {}, { query: 'from:alice' }],
      ['sort', {}, { sort: 'oldest' }],
      ['includeDeleted', {}, { includeDeleted: true }],
      ['folderPath', {}, { folderPath: 'Mail/Local Folders/Inbox/Archiv' }],
      [
        'timeZone',
        { query: 'after:2020-01-11' },
        { query: 'after:2020-01-11', timeZone: 'Europe/Berlin' },
      ],
    ] as const)(
      'keeps the hit list order and answers another %s afresh',
      async (_, listed, other) => {
        const { session, db } = await indexedCorpus();
        const listedPage: SearchRequest = {
          ...search,
          ...listed,
          withTotal: false,
        };
        const otherPage: SearchRequest = { ...listedPage, ...other };
        session.search('archive', { ...listedPage, withTotal: true });
        const listedIds = ids(session.search('archive', listedPage).rows);
        const otherBefore = searchMessages(db, otherPage).rows;

        const { rows } = session.search('archive', otherPage);

        expect(rows).toEqual(otherBefore);
        expect(ids(rows)).not.toEqual(listedIds);

        db.exec('UPDATE message SET date = NULL');
        const listedAfter = searchMessages(db, listedPage).rows;
        const otherAfter = searchMessages(db, otherPage).rows;

        expect(ids(listedAfter)).not.toEqual(listedIds);
        expect(ids(otherAfter)).not.toEqual(ids(otherBefore));
        expect(ids(session.search('archive', listedPage).rows)).toEqual(
          listedIds,
        );
        expect(session.search('archive', otherPage).rows).toEqual(otherAfter);
      },
    );

    it('keeps the hit list across a refused search', async () => {
      const { session, db } = await indexedCorpus();
      const listed = buildList(session, db);
      db.exec('UPDATE message SET date = NULL');

      expect(() => session.search('other', firstPage)).toThrow(
        OtherArchiveOpenError,
      );

      expect(ids(session.search('archive', page(4)).rows)).toEqual(listed);
    });

    it('drops the hit list when an index run starts', async () => {
      const { session, db } = await indexedCorpus();
      const listed = buildList(session, db);
      db.exec('UPDATE message SET date = NULL');

      await expect(
        session.startIndex(unconfirmed, silent),
      ).resolves.toMatchObject({ kind: 'finished' });
      const fresh = searchMessages(db, page(4)).rows;

      expect(ids(fresh)).not.toEqual(listed);
      expect(session.search('archive', page(4)).rows).toEqual(fresh);
    });

    it('answers per page while an index run is in progress', async () => {
      const opened = memoryDatabase();
      if (opened.kind !== 'opened') throw new Error('unreachable');
      const session = newSession(() => Promise.resolve(opened));
      const { tree, detected } = await corpusScan();
      await session.open('archive');
      session.useScan(tree, detected, 'archive');
      const answers: { served: MessageRow[]; fresh: MessageRow[] }[] = [];

      await session.startIndex(unconfirmed, () => {
        if (answers.length === 0) session.search('archive', firstPage);
        answers.push({
          served: session.search('archive', page(2)).rows,
          fresh: searchMessages(opened.db, page(2)).rows,
        });
      });

      expect(
        new Set(answers.map(({ fresh }) => ids(fresh).join())).size,
      ).toBeGreaterThan(1);
      for (const { served, fresh } of answers) expect(served).toEqual(fresh);
    });
  });

  it('opening another archive cancels the running index', async () => {
    const session = newSession();
    const { tree, detected } = await corpusScan();
    await session.open('a');
    session.useScan(tree, detected, 'a');
    let reopened: Promise<unknown> | undefined;

    const outcome = await session.startIndex(unconfirmed, () => {
      reopened ??= session.open('b');
    });
    await reopened;

    expect(outcome).toMatchObject({
      kind: 'finished',
      summary: { status: 'cancelled' },
    });
    expect(session.search('b', search).total).toBe(0);
  });

  it('closes the previous database when another archive opens', async () => {
    const first = memoryDatabase();
    const second = memoryDatabase();
    const queue = [first, second];
    const session = newSession(() =>
      Promise.resolve(defined(queue.shift(), 'a queued database')),
    );

    await session.open('a');
    await session.open('b');

    expect(first.kind === 'opened' && first.db.isOpen()).toBe(false);
    expect(second.kind === 'opened' && second.db.isOpen()).toBe(true);
  });

  it('serialises concurrent opens so only the last database stays open', async () => {
    const first = memoryDatabase();
    const second = memoryDatabase();
    const queue = [first, second];
    const session = newSession(async () => {
      await Promise.resolve();
      return defined(queue.shift(), 'a queued database');
    });

    await Promise.all([session.open('a'), session.open('b')]);

    expect(first.kind === 'opened' && first.db.isOpen()).toBe(false);
    expect(second.kind === 'opened' && second.db.isOpen()).toBe(true);
    expect(session.search('b', search).total).toBe(0);
  });

  it('keeps opening after an open failed', async () => {
    const queue = [new Error('boom'), memoryDatabase()];
    const session = newSession(() => {
      const next = defined(queue.shift(), 'a queued open result');
      return next instanceof Error
        ? Promise.reject(next)
        : Promise.resolve(next);
    });

    const failed = session.open('a');
    const next = session.open('b');

    await expect(failed).rejects.toThrow('boom');
    await expect(next).resolves.toMatchObject({ kind: 'opened' });
  });

  it('re-indexes the same archive without a new scan', async () => {
    const session = newSession(() => Promise.resolve(memoryDatabase()));
    const { tree, detected } = await corpusScan();
    await session.open('a');
    session.useScan(tree, detected, 'a');
    await session.startIndex(unconfirmed, silent);

    await expect(
      session.startIndex(unconfirmed, silent),
    ).resolves.toMatchObject({ kind: 'finished' });
  });

  it('keeps the index of a mailbox the rescan could not read or list', async () => {
    const session = newSession();
    const mailboxes = queryCorpusMailboxes();
    const filesOf = (unreadablePath?: string) =>
      mailboxes.map(({ path, bytes }) => ({
        path,
        file:
          path === unreadablePath
            ? null
            : new File([bytes.slice()], path, { lastModified: 1 }),
      }));
    const first = listSourceTree('archive', filesOf());
    await session.open('archive');
    session.useScan(first, await detectArchive(first), 'archive');
    await session.startIndex(unconfirmed, silent);
    const before = session.search('archive', search).total;

    const unlistedMailboxPath = elementAt(mailboxes, 2).path;
    const unreadable = listSourceTree(
      'archive',
      filesOf(elementAt(mailboxes, 0).path).slice(0, 2),
      [unlistedMailboxPath.slice(0, unlistedMailboxPath.lastIndexOf('/'))],
    );
    session.useScan(unreadable, await detectArchive(unreadable), 'archive');
    await session.startIndex(unconfirmed, silent);

    expect(session.search('archive', search).total).toBe(before);
  });

  describe('a directory whose listing fails on some walks only', () => {
    const DIRECTORY = 'Mail/Local Folders/Inbox.sbd';

    /** The directory lists on every walk except the numbered ones (1 is the scan). */
    function failingOnWalks(failing: number[]): SourceTree {
      const files = queryCorpusMailboxes().map(({ path, bytes }) => ({
        path,
        file: new File([bytes.slice()], path, { lastModified: 1 }),
      }));
      let walks = 0;
      return {
        rootName: 'archive',
        async *entries(options) {
          walks++;
          if (!failing.includes(walks)) {
            yield* listSourceTree('archive', files).entries(options);
            return;
          }
          options?.onUnreadableDirectory?.(DIRECTORY, new Error('denied'));
          yield* listSourceTree(
            'archive',
            files.filter(({ path }) => !path.startsWith(`${DIRECTORY}/`)),
          ).entries(options);
        },
      };
    }

    async function indexedTotal(session: IndexSession): Promise<number> {
      const { tree, detected } = await corpusScan();
      await session.open('archive');
      session.useScan(tree, detected, 'archive');
      await session.startIndex(unconfirmed, silent);
      return session.search('archive', search).total ?? -1;
    }

    it('keeps the index when only the scan could not list it', async () => {
      const session = newSession();
      const before = await indexedTotal(session);

      const tree = failingOnWalks([1]);
      session.useScan(tree, await detectArchive(tree), 'archive');
      await session.startIndex(unconfirmed, silent);

      expect(session.search('archive', search).total).toBe(before);
    });

    it('keeps the index when resuming after a scan that could not list it', async () => {
      const session = newSession();
      const before = await indexedTotal(session);

      const tree = failingOnWalks([1, 2]);
      session.useScan(tree, await detectArchive(tree), 'archive');
      await session.startIndex(unconfirmed, silent);
      await session.startIndex(unconfirmed, silent);

      expect(session.search('archive', search).total).toBe(before);
    });
  });

  it('returns folder counts a caller can change without touching the cache', async () => {
    const session = newSession();
    const { tree, detected } = await corpusScan();
    await session.open('archive');
    session.useScan(tree, detected, 'archive');
    await session.startIndex(unconfirmed, silent);

    const counts = session.listFolders('archive', { includeDeleted: false });
    elementAt(counts, 0).messages = 99;
    counts.pop();

    expect(
      session.listFolders('archive', { includeDeleted: false }),
    ).toHaveLength(3);
    expect(
      elementAt(session.listFolders('archive', { includeDeleted: false }), 0)
        .messages,
    ).toBe(2);
  });

  it('caches folder counts until the next index run finishes', async () => {
    const opened = memoryDatabase();
    if (opened.kind !== 'opened') throw new Error('unreachable');
    const session = newSession(() => Promise.resolve(opened));
    const { tree, detected } = await corpusScan();
    await session.open('archive');
    session.useScan(tree, detected, 'archive');
    await session.startIndex(unconfirmed, silent);
    const folders = () =>
      session.listFolders('archive', { includeDeleted: false });
    const before = folders();

    opened.db.exec('UPDATE message SET is_deleted = 1');

    expect(folders()).toEqual(before);
    expect(
      session.listFolders('archive', { includeDeleted: true }),
    ).not.toEqual(before);
    await session.startIndex(unconfirmed, silent);
    expect(folders()).toEqual([]);
  });

  describe('one walk per open', () => {
    it('walks again for a run confirmed after it was declined', async () => {
      const session = newSession();
      const counted = countingWalks(treeOf(queryCorpusMailboxes()));
      const detected = exceedingMemoryLimit(await detectArchive(counted.tree));
      await session.open('archive');
      session.useScan(counted.tree, detected, 'archive');

      await expect(
        session.startIndex(unconfirmed, silent),
      ).resolves.toMatchObject({
        kind: 'needs-memory-confirmation',
      });
      await expect(
        session.startIndex({ indexInMemoryConfirmed: true }, silent),
      ).resolves.toMatchObject({ kind: 'finished' });

      expect(counted.walks()).toBe(2);
    });

    it("lets go of the scan's walk when a run is declined", async () => {
      const session = newSession();
      await session.open('archive');
      const walked = await useWatchedScan(session, exceedingMemoryLimit);
      await expect(
        session.startIndex(unconfirmed, silent),
      ).resolves.toMatchObject({ kind: 'needs-memory-confirmation' });

      await collectGarbage();

      expectCollected(walked);
      expect(session.search('archive', search).total).toBe(0);
    });

    it("lets go of the scan's walk when opening the index fails", async () => {
      const session = newSession(() =>
        Promise.reject(new Error('storage gone')),
      );
      const walked = await useWatchedScan(session);
      await expect(session.open('archive')).rejects.toThrow('storage gone');

      await collectGarbage();

      expectCollected(walked);
      await expect(session.startIndex(unconfirmed, silent)).rejects.toThrow(
        'No index is open',
      );
    });

    it("lets go of the scan's walk when the index does not open", async () => {
      const session = newSession(() =>
        Promise.resolve({ kind: 'locked', reason: 'held' }),
      );
      const walked = await useWatchedScan(session);
      await expect(session.open('archive')).resolves.toMatchObject({
        kind: 'locked',
      });

      await collectGarbage();

      expectCollected(walked);
      await expect(session.startIndex(unconfirmed, silent)).rejects.toThrow(
        'No index is open',
      );
    });

    it('indexes the same messages after a declined run as on the scan walk', async () => {
      async function indexedRows(declineFirst: boolean) {
        const session = newSession();
        const { tree, detected } = await corpusScan();
        await session.open('archive');
        session.useScan(tree, exceedingMemoryLimit(detected), 'archive');
        if (declineFirst) await session.startIndex(unconfirmed, silent);
        await session.startIndex({ indexInMemoryConfirmed: true }, silent);
        return {
          rows: session.search('archive', search).rows,
          folders: session.listFolders('archive', { includeDeleted: false }),
        };
      }

      const onScanWalk = await indexedRows(false);

      expect(onScanWalk.rows).toHaveLength(7);
      expect(await indexedRows(true)).toEqual(onScanWalk);
    });

    it("runs the first index on the scan's walk", async () => {
      const session = newSession();
      const counted = countingWalks(treeOf(queryCorpusMailboxes()));
      const detected = await detectArchive(counted.tree);
      await session.open('archive');
      session.useScan(counted.tree, detected, 'archive');

      await session.startIndex(unconfirmed, silent);

      expect(counted.walks()).toBe(1);
      expect(session.search('archive', search).total).toBe(7);
    });

    it('walks the folder again for a later run', async () => {
      const session = newSession();
      const counted = countingWalks(treeOf(queryCorpusMailboxes()));
      const detected = await detectArchive(counted.tree);
      await session.open('archive');
      session.useScan(counted.tree, detected, 'archive');
      await session.startIndex(unconfirmed, silent);

      await session.startIndex(unconfirmed, silent);

      expect(counted.walks()).toBe(2);
    });

    it('indexes a mailbox changed after the first run on the next run', async () => {
      const session = newSession();
      let files = listedFiles(queryCorpusMailboxes(), 1);
      const tree: SourceTree = {
        rootName: 'archive',
        entries: (options) => listSourceTree('archive', files).entries(options),
      };
      await session.open('archive');
      session.useScan(tree, await detectArchive(tree), 'archive');
      await session.startIndex(unconfirmed, silent);

      files = listedFiles(mailboxesWithChangedInbox(), 2);
      await session.startIndex(unconfirmed, silent);

      expect(session.search('archive', { ...search, query: 'xie' }).total).toBe(
        1,
      );
    });

    it("serves a read before the first run from the scan's walk", async () => {
      const filled = await buildQueryCorpus();
      databases.push(filled);
      const session = newSession(() =>
        Promise.resolve({ kind: 'opened', db: filled, storage: 'memory' }),
      );
      const counted = countingWalks(treeOf(queryCorpusMailboxes()));
      await session.open('archive');
      session.useScan(
        counted.tree,
        await detectArchive(counted.tree),
        'archive',
      );

      await expect(
        session.getMessage('archive', idOf(session, 'from:müller')),
      ).resolves.toMatchObject({ kind: 'loaded' });
      expect(counted.walks()).toBe(1);
    });

    it('keeps no entries of a scan that found no mailbox', async () => {
      const filled = await buildQueryCorpus();
      databases.push(filled);
      const session = newSession(() =>
        Promise.resolve({ kind: 'opened', db: filled, storage: 'memory' }),
      );
      const counted = countingWalks(
        treeOf([{ path: 'notes.txt', bytes: new TextEncoder().encode('x') }]),
      );
      const detected = await detectArchive(counted.tree);
      await session.open('archive');
      session.useScan(counted.tree, detected, 'archive');

      await session.getMessage('archive', idOf(session, 'from:müller'));

      expect(detected.scan.mailboxes).toEqual([]);
      expect(counted.walks()).toBe(2);
    });

    it('a scan that lands during a run keeps its own entries', async () => {
      const session = newSession();
      const { tree, detected } = await corpusScan();
      const counted = countingWalks(
        listSourceTree('archive', listedFiles(mailboxesWithChangedInbox(), 2)),
      );
      const changedScan = await detectArchive(counted.tree);
      await session.open('archive');
      session.useScan(tree, detected, 'archive');
      let landed = false;
      await session.startIndex(unconfirmed, () => {
        if (landed) return;
        landed = true;
        session.useScan(counted.tree, changedScan, 'archive');
      });

      await session.startIndex(unconfirmed, silent);

      expect(counted.walks()).toBe(1);
      expect(session.search('archive', { ...search, query: 'xie' }).total).toBe(
        1,
      );
    });
  });

  describe('reading messages', () => {
    let db: Database;

    async function indexedSession(
      mailboxes: { path: string; bytes: Uint8Array }[] = queryCorpusMailboxes(),
    ): Promise<IndexSession> {
      const opened = memoryDatabase();
      if (opened.kind !== 'opened') throw new Error('unreachable');
      db = opened.db;
      const session = newSession(() => Promise.resolve(opened));
      const tree = treeOf(mailboxes);
      await session.open('archive');
      session.useScan(tree, await detectArchive(tree), 'archive');
      await session.startIndex(unconfirmed, silent);
      return session;
    }

    it('reads an indexed message from the scanned folder', async () => {
      const session = await indexedSession();

      const outcome = await session.getMessage(
        'archive',
        idOf(session, 'from:müller'),
      );

      expect(outcome).toMatchObject({
        kind: 'loaded',
        message: { subject: 'Stromrechnung März' },
        locations: [
          { folderPath: INBOX, deleted: false, listed: true, shown: true },
        ],
      });
    });

    it('shows the header date the list shows', async () => {
      const session = await indexedSession();
      const row = elementAt(
        session.search('archive', { ...search, query: 'from:müller' }).rows,
        0,
      );

      const outcome = await session.getMessage('archive', row.id);

      expect(row.date).toBe(1552636800);
      expect(outcome).toMatchObject({
        kind: 'loaded',
        message: { date: row.date },
      });
    });

    it('shows the separator date the list shows without a header date', async () => {
      const undated = messageBytes(['Subject: undated', '', 'x'], 'lf');
      const session = await indexedSession([
        { path: 'undated', bytes: mbox(undated) },
      ]);
      const row = elementAt(session.search('archive', search).rows, 0);

      const outcome = await session.getMessage('archive', row.id);

      expect(row.date).toBe(1502709825);
      expect(outcome).toMatchObject({
        kind: 'loaded',
        message: { date: row.date },
      });
    });

    it('shows the tbb record time the list shows without a header date', async () => {
      const session = await indexedSession([
        {
          path: 'Bat/Inbox/MESSAGES.tbb',
          bytes: tbbFile([
            {
              receivedAt: 883613263,
              flags: 0,
              message: 'Subject: undated\r\n\r\nx\r\n',
            },
          ]),
        },
      ]);
      const row = elementAt(session.search('archive', search).rows, 0);

      const outcome = await session.getMessage('archive', row.id);

      expect(row.date).toBe(883613263);
      expect(outcome).toMatchObject({
        kind: 'loaded',
        message: { date: row.date },
      });
    });

    it('lists every location of a deduplicated message', async () => {
      const session = await indexedSession();

      const outcome = await session.getMessage(
        'archive',
        idOf(session, 'subject:quarterly'),
      );

      expect(outcome.kind).toBe('loaded');
      if (outcome.kind !== 'loaded') return;
      expect(outcome.locations.map((l) => l.folderPath).sort()).toEqual([
        INBOX,
        `${INBOX}/Archiv`,
      ]);
      expect(outcome.locations.filter((l) => l.shown)).toHaveLength(1);
      expect(new Set(outcome.locations.map((l) => l.id)).size).toBe(2);
    });

    it('returns the raw source as stored', async () => {
      const session = await indexedSession();
      const id = idOf(session, 'from:müller');
      const location = elementAt(
        defined(readMessageLocations(db, id), 'the locations of the message')
          .locations,
        0,
      );

      const outcome = await session.getRawMessage('archive', id);

      expect(outcome).toMatchObject({
        kind: 'loaded',
        truncated: false,
        size: location.length,
      });
      expect(outcome.kind === 'loaded' && outcome.text).toContain(
        'Subject: Stromrechnung März',
      );
    });

    it('caps the raw source', async () => {
      const session = await indexedSession([
        { path: 'big', bytes: mbox(largeAttachmentMessage(6_000_000)) },
      ]);
      const { id } = elementAt(session.search('archive', search).rows, 0);

      const outcome = await session.getRawMessage('archive', id);

      expect(outcome).toMatchObject({ kind: 'loaded', truncated: true });
      if (outcome.kind !== 'loaded') return;
      expect(outcome.text.length).toBeLessThanOrEqual(RAW_SOURCE_LIMIT);
      expect(outcome.size).toBeGreaterThan(RAW_SOURCE_LIMIT);
    });

    it('reports parse-failed and still serves the raw source', async () => {
      const padding = Array.from(
        { length: 2200 },
        () => `X-Pad: ${'a'.repeat(1000)}`,
      );
      const session = await indexedSession([
        {
          path: 'broken',
          bytes: mbox(messageBytes([...padding, '', 'x'], 'lf')),
        },
      ]);
      const { id } = elementAt(session.search('archive', search).rows, 0);

      const outcome = await session.getMessage('archive', id);

      expect(outcome).toMatchObject({ kind: 'parse-failed' });
      expect(outcome.kind === 'parse-failed' && outcome.reason).toMatch(
        /^Could not parse the message/,
      );
      await expect(session.getRawMessage('archive', id)).resolves.toMatchObject(
        {
          kind: 'loaded',
        },
      );
    });

    it('hands out the unescaped bytes of the shown copy', async () => {
      const message = messageBytes(
        ['Subject: escaped', '', 'Hello', '>From the archive'],
        'lf',
      );
      const session = await indexedSession([
        { path: 'escaped', bytes: mbox(message) },
      ]);
      const { id } = elementAt(session.search('archive', search).rows, 0);

      const outcome = await session.getMessage('archive', id);

      const text =
        outcome.kind === 'loaded'
          ? Buffer.from(outcome.content).toString()
          : '';
      expect(text).toContain('\nHello\nFrom the archive\n');
      expect(text).not.toContain('>From');
    });

    it('reports stale when the mailbox changed after indexing', async () => {
      const session = await indexedSession();
      const id = idOf(session, 'from:müller');
      const tree = treeOf(mailboxesWithChangedInbox());
      session.useScan(tree, await detectArchive(tree), 'archive');

      await expect(session.getMessage('archive', id)).resolves.toMatchObject({
        kind: 'stale',
        locations: [{ folderPath: INBOX, shown: false }],
      });
      await expect(session.getRawMessage('archive', id)).resolves.toEqual({
        kind: 'stale',
      });
    });

    it('reports stale for a mailbox the current scan no longer holds', async () => {
      const session = await indexedSession();
      const id = idOf(session, 'subject:meeting');
      const remaining = queryCorpusMailboxes().filter(
        ({ path }) => path !== `${INBOX}.sbd/Archiv`,
      );
      const tree = treeOf(remaining);
      session.useScan(tree, await detectArchive(tree), 'archive');

      await expect(session.getMessage('archive', id)).resolves.toMatchObject({
        kind: 'stale',
      });
      await expect(session.getRawMessage('archive', id)).resolves.toEqual({
        kind: 'stale',
      });
    });

    it('reports files-unavailable for an index opened without a folder', async () => {
      const db = await buildQueryCorpus();
      databases.push(db);
      const session = newSession(() =>
        Promise.resolve({ kind: 'opened', db, storage: 'memory' }),
      );
      await session.open('archive');

      await expect(session.getMessage('archive', 1)).resolves.toMatchObject({
        kind: 'files-unavailable',
      });
      await expect(session.getRawMessage('archive', 1)).resolves.toEqual({
        kind: 'files-unavailable',
      });
    });

    it('does not read from a scan for another archive that landed while the index opened', async () => {
      const db = await buildQueryCorpus();
      databases.push(db);
      const tree = treeOf(queryCorpusMailboxes());
      const detected = await detectArchive(tree);
      const session = newSession(() => {
        session.useScan(tree, detected, 'other');
        return Promise.resolve({ kind: 'opened', db, storage: 'memory' });
      });

      await session.open('archive');

      await expect(session.getMessage('archive', 1)).resolves.toMatchObject({
        kind: 'files-unavailable',
      });
      session.assignScan('archive');
      await expect(session.getMessage('archive', 1)).resolves.toMatchObject({
        kind: 'loaded',
      });
    });

    it('forgets the folder on close', async () => {
      const filled = await Promise.all([
        buildQueryCorpus(),
        buildQueryCorpus(),
      ]);
      databases.push(...filled);
      const session = newSession(() =>
        Promise.resolve({
          kind: 'opened',
          db: defined(filled.shift(), 'a filled database'),
          storage: 'memory',
        }),
      );
      const tree = treeOf(queryCorpusMailboxes());
      await session.open('archive');
      session.useScan(tree, await detectArchive(tree), 'archive');
      await expect(session.getMessage('archive', 1)).resolves.toMatchObject({
        kind: 'loaded',
      });
      await session.close();
      await expect(session.getMessage('archive', 1)).rejects.toThrow(
        'No index is open',
      );
      await session.open('archive');

      await expect(session.getMessage('archive', 1)).resolves.toMatchObject({
        kind: 'files-unavailable',
      });
    });

    it('reads while an index runs, from the sources of that run', async () => {
      const session = newSession();
      const { tree, detected } = await corpusScan();
      await session.open('archive');
      session.useScan(tree, detected, 'archive');
      const reads: Promise<MessageOutcome>[] = [];

      await session.startIndex(unconfirmed, ({ total }: IndexProgress) => {
        if (total.mailboxesDone === 0) return;
        reads.push(session.getMessage('archive', 1));
      });

      expect(reads.length).toBeGreaterThan(0);
      for (const read of reads) {
        await expect(read).resolves.toMatchObject({ kind: 'loaded' });
      }
    });

    it('reads from the folder scanned last when a scan lands during the walk', async () => {
      const session = newSession();
      const { tree: original, detected } = await corpusScan();
      const changed = treeOf(mailboxesWithChangedInbox());
      const changedScan = await detectArchive(changed);
      const racing: SourceTree = {
        rootName: original.rootName,
        async *entries(options) {
          session.useScan(changed, changedScan, 'archive');
          yield* original.entries(options);
        },
      };
      await session.open('archive');
      session.useScan(racing, detected, 'archive');
      await session.startIndex(unconfirmed, silent);
      await session.startIndex(unconfirmed, silent);
      const { id } = elementAt(
        session.search('archive', { ...search, query: 'from:müller' }).rows,
        0,
      );

      await expect(session.getMessage('archive', id)).resolves.toMatchObject({
        kind: 'stale',
      });
    });

    it('finishes a read that started before a new scan', async () => {
      const session = await indexedSession();
      const id = idOf(session, 'from:müller');
      const changed = treeOf(mailboxesWithChangedInbox());

      const read = session.getMessage('archive', id);
      session.useScan(changed, await detectArchive(changed), 'archive');

      await expect(read).resolves.toMatchObject({ kind: 'loaded' });
      await expect(session.getMessage('archive', id)).resolves.toMatchObject({
        kind: 'stale',
      });
    });

    it('finishes a read that started before another archive opens', async () => {
      const filled = await buildQueryCorpus();
      databases.push(filled);
      const queue: OpenedIndexDatabase[] = [
        { kind: 'opened', db: filled, storage: 'memory' },
        memoryDatabase(),
      ];
      const session = newSession(() =>
        Promise.resolve(defined(queue.shift(), 'a queued database')),
      );
      const tree = treeOf(queryCorpusMailboxes());
      await session.open('a');
      session.useScan(tree, await detectArchive(tree), 'a');

      const read = session.getMessage('a', 1);
      const reopened = session.open('b');

      await expect(read).resolves.toMatchObject({ kind: 'loaded' });
      await reopened;
      await expect(session.getMessage('b', 1)).resolves.toEqual({
        kind: 'not-found',
      });
    });

    it('close cancels a running index', async () => {
      const session = newSession();
      const { tree, detected } = await corpusScan();
      await session.open('archive');
      session.useScan(tree, detected, 'archive');
      let closed: Promise<void> | undefined;

      const outcome = await session.startIndex(unconfirmed, () => {
        closed ??= session.close();
      });
      await closed;

      expect(outcome).toMatchObject({
        kind: 'finished',
        summary: { status: 'cancelled' },
      });
      expect(() => session.search('archive', search)).toThrow(
        'No index is open',
      );
    });

    it('cancels a running index before removing the database', async () => {
      const markers: string[] = [];
      const session = newSession(undefined, () => {
        markers.push('removed');
        return Promise.resolve({ kind: 'removed' });
      });
      const { tree, detected } = await corpusScan();
      await session.open('archive');
      session.useScan(tree, detected, 'archive');
      let removal: Promise<unknown> | undefined;

      const outcome = await session.startIndex(unconfirmed, () => {
        removal ??= session.removeIndex('archive');
      });
      markers.push(
        `run ${(outcome as { summary: { status: string } }).summary.status}`,
      );
      await removal;

      expect(markers).toEqual(['run cancelled', 'removed']);
    });

    it('reports not-found for an unknown id', async () => {
      const session = await indexedSession();

      await expect(session.getMessage('archive', 9999)).resolves.toEqual({
        kind: 'not-found',
      });
      await expect(session.getRawMessage('archive', 9999)).resolves.toEqual({
        kind: 'not-found',
      });
    });

    it('returns the index report', async () => {
      const session = await indexedSession();

      expect(session.getIndexReport('archive')).toEqual(readIndexReport(db));
    });

    it('refuses reads for an archive that is not the open one', async () => {
      const session = await indexedSession();
      const id = idOf(session, 'from:müller');

      expect(() => session.search('other', search)).toThrow(
        OtherArchiveOpenError,
      );
      expect(() =>
        session.listFolders('other', { includeDeleted: false }),
      ).toThrow(OtherArchiveOpenError);
      expect(() => session.getIndexReport('other')).toThrow(
        OtherArchiveOpenError,
      );
      await expect(session.getMessage('other', id)).rejects.toThrow(
        OtherArchiveOpenError,
      );
      await expect(session.getRawMessage('other', id)).rejects.toThrow(
        OtherArchiveOpenError,
      );
    });

    it('rejects reads without an open index', async () => {
      const session = newSession();

      await expect(session.getMessage('archive', 1)).rejects.toThrow(
        'No index is open',
      );
      await expect(session.getRawMessage('archive', 1)).rejects.toThrow(
        'No index is open',
      );
      expect(() => session.getIndexReport('archive')).toThrow(
        'No index is open',
      );
    });
  });

  it('refuses a read for the archive that was open before another opened', async () => {
    const filled = await buildQueryCorpus();
    databases.push(filled);
    const queue: OpenedIndexDatabase[] = [
      { kind: 'opened', db: filled, storage: 'memory' },
      memoryDatabase(),
    ];
    const session = newSession(() =>
      Promise.resolve(defined(queue.shift(), 'a queued database')),
    );
    await session.open('a');
    await session.open('b');

    expect(() => session.search('a', search)).toThrow(OtherArchiveOpenError);
    expect(session.search('b', search).total).toBe(0);
  });

  it('names the refusal so it survives the worker boundary', () => {
    const refusal = new OtherArchiveOpenError();

    expect(refusal.name).toBe('OtherArchiveOpenError');
    expect(refusal.message).toBe('Another archive is open');
  });

  it('refuses to index a scan of another archive', async () => {
    const session = newSession();
    const { tree, detected } = await corpusScan();
    await session.open('b');
    session.useScan(tree, detected, 'a');

    await expect(session.startIndex(unconfirmed, silent)).rejects.toThrow(
      'The scan belongs to another archive',
    );
    expect(session.search('b', search).total).toBe(0);
  });

  it('refuses a scan made before opening another archive', async () => {
    const session = newSession();
    const { tree, detected } = await corpusScan();
    session.useScan(tree, detected, 'a');
    await session.open('b');

    await expect(session.startIndex(unconfirmed, silent)).rejects.toThrow(
      'The scan belongs to another archive',
    );
  });

  it('indexes a scan assigned to another archive', async () => {
    const session = newSession();
    const { tree, detected } = await corpusScan();
    session.useScan(tree, detected, 'a');
    session.assignScan('b');
    await session.open('b');

    await expect(
      session.startIndex(unconfirmed, silent),
    ).resolves.toMatchObject({ kind: 'finished' });
  });

  it('refuses to assign without a fresh scan', async () => {
    const session = newSession();
    expect(() => session.assignScan('b')).toThrow('No fresh scan to assign');
    const { tree, detected } = await corpusScan();
    session.useScan(tree, detected, 'a');
    await session.open('a');
    await expect(
      session.startIndex(unconfirmed, silent),
    ).resolves.toMatchObject({ kind: 'finished' });

    expect(() => session.assignScan('b')).toThrow('No fresh scan to assign');
  });

  it('reports write-failed when the database is full', async () => {
    const opened = memoryDatabase();
    if (opened.kind !== 'opened') throw new Error('unreachable');
    const session = newSession(() => Promise.resolve(opened));
    const bulky = corpusMessage({
      from: 'a@example.com',
      to: ['b@example.com'],
      subject: 'Bulky',
      body: 'lorem ipsum dolor '.repeat(20_000),
    });
    const tree = listSourceTree('archive', [
      {
        path: 'Inbox',
        file: new File([mbox(bulky).slice()], 'Inbox', { lastModified: 1 }),
      },
    ]);
    await session.open('archive');
    session.useScan(tree, await detectArchive(tree), 'archive');
    const pages = opened.db.selectValue('PRAGMA page_count') as number;
    opened.db.exec(`PRAGMA max_page_count = ${pages}`);

    const reported: string[] = [];
    const warn = sqlite3.config.warn;
    sqlite3.config.warn = (...args: unknown[]) => reported.push(args.join(' '));
    let outcome;
    try {
      outcome = await session.startIndex(unconfirmed, silent);
    } finally {
      sqlite3.config.warn = warn;
    }

    expect(outcome).toMatchObject({ kind: 'write-failed' });
    expect(outcome.kind === 'write-failed' && outcome.reason).toContain(
      'SQLITE_FULL',
    );
    expect(reported.join('\n')).toContain('SQLITE_FULL');
    opened.db.exec('PRAGMA max_page_count = 1000000');
    await expect(
      session.startIndex(unconfirmed, silent),
    ).resolves.toMatchObject({ kind: 'finished' });
  });

  describe('an error thrown during the run', () => {
    async function startWithParseFailing(
      error: Error,
    ): Promise<{ session: IndexSession; outcome: Promise<unknown> }> {
      const session = new IndexSession({
        openDatabase: () => Promise.resolve(memoryDatabase()),
        removeDatabase: () => Promise.resolve({ kind: 'removed' }),
        indexer: {
          formats: MAILBOX_FORMATS,
          parse: () => Promise.reject(error),
          hash: sha256,
        },
      });
      const { tree, detected } = await corpusScan();
      await session.open('archive');
      session.useScan(tree, detected, 'archive');
      return { session, outcome: session.startIndex(unconfirmed, silent) };
    }

    const sqliteError = (resultCode: number) =>
      Object.assign(new Error(`result ${resultCode}`), {
        name: 'SQLite3Error',
        resultCode,
      });

    it.each([
      ['SQLITE_FULL', () => sqlite3.capi.SQLITE_FULL],
      ['SQLITE_IOERR', () => sqlite3.capi.SQLITE_IOERR],
      ['SQLITE_IOERR_WRITE', () => sqlite3.capi.SQLITE_IOERR_WRITE],
      ['SQLITE_NOMEM', () => sqlite3.capi.SQLITE_NOMEM],
    ])('reports %s as write-failed', async (_name, code) => {
      const { outcome } = await startWithParseFailing(sqliteError(code()));

      await expect(outcome).resolves.toMatchObject({ kind: 'write-failed' });
    });

    it('reports a wasm allocation failure as write-failed', async () => {
      const failure = Object.assign(new Error('alloc'), {
        name: 'WasmAllocError',
      });
      const { outcome } = await startWithParseFailing(failure);

      await expect(outcome).resolves.toMatchObject({ kind: 'write-failed' });
    });

    it('rejects on any other SQLite error and lets the next run start', async () => {
      const { session, outcome } = await startWithParseFailing(
        sqliteError(sqlite3.capi.SQLITE_CONSTRAINT),
      );

      await expect(outcome).rejects.toThrow('result 19');
      await expect(session.startIndex(unconfirmed, silent)).rejects.toThrow(
        'result 19',
      );
    });
  });

  describe('progress the page cannot take', () => {
    const channels: MessageChannel[] = [];

    afterEach(() => {
      for (const { port1, port2 } of channels.splice(0)) {
        port1.close();
        port2.close();
      }
    });

    function pageProgress(
      receive: (progress: IndexProgress) => void,
    ): PageProgress {
      const channel = new MessageChannel();
      channels.push(channel);
      Comlink.expose(receive, channel.port1);
      return Comlink.wrap<(progress: IndexProgress) => void>(channel.port2);
    }

    async function scannedSession(): Promise<IndexSession> {
      const session = newSession();
      const { tree, detected } = await corpusScan();
      await session.open('archive');
      session.useScan(tree, detected, 'archive');
      return session;
    }

    it('delivers progress to the page', async () => {
      const received: IndexProgress[] = [];
      const page = pageProgress((progress) => received.push(progress));
      const session = await scannedSession();

      const outcome = await session.startIndex(
        unconfirmed,
        relayProgress(page),
      );

      expect(outcome).toMatchObject({ kind: 'finished' });
      await vi.waitFor(() => expect(received.length).toBeGreaterThan(0));
    });

    it("finishes the run when the page's progress handler throws", async () => {
      const received: IndexProgress[] = [];
      const page = pageProgress((progress) => {
        received.push(progress);
        throw new Error('page gone');
      });
      const session = await scannedSession();
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      try {
        const outcome = await session.startIndex(
          unconfirmed,
          relayProgress(page),
        );

        expect(outcome).toMatchObject({
          kind: 'finished',
          summary: { status: 'completed' },
        });
        expect(session.search('archive', search).total).toBe(7);
        await vi.waitFor(() => expect(received.length).toBeGreaterThan(0));
        // The port answers in order, so the relayed reports have their rejections by the time this one arrives.
        await expect(page(elementAt(received, 0))).rejects.toThrow('page gone');
        await new Promise((resolve) => setImmediate(resolve));
      } finally {
        process.off('unhandledRejection', unhandled);
      }

      expect(unhandled).not.toHaveBeenCalled();
    });

    it('finishes the run when the page released its progress handler', async () => {
      const page = pageProgress(silent);
      page[Comlink.releaseProxy]();
      const session = await scannedSession();

      const outcome = await session.startIndex(
        unconfirmed,
        relayProgress(page),
      );

      expect(outcome).toMatchObject({ kind: 'finished' });
      expect(session.search('archive', search).total).toBe(7);
    });
  });
});
