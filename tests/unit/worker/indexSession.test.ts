import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { detectArchive } from '../../../src/core/archive/detectArchive';
import type { ScanResult } from '../../../src/core/archive/model';
import type { IndexProgress } from '../../../src/core/index/types';
import { parseMessage } from '../../../src/core/parse/parseMessage';
import { mboxReader } from '../../../src/core/readers/mbox/mboxReader';
import { initSqliteModule } from '../../../src/core/search/sqliteModule';
import {
  listSourceTree,
  type SourceTree,
} from '../../../src/core/source/sourceTree';
import type { SearchRequest } from '../../../src/core/query/searchMessages';
import type { OpenedIndexDatabase } from '../../../src/worker/indexDatabase';
import { IndexSession } from '../../../src/worker/indexSession';
import { buildQueryCorpus, queryCorpusMailboxes } from '../helpers/queryCorpus';
import { sha256 } from '../helpers/sha256';

const silent = () => undefined;

const search: SearchRequest = {
  query: '',
  sort: 'newest',
  offset: 0,
  limit: 50,
  includeDeleted: false,
  withTotal: true,
};

const unconfirmed = { indexInMemoryConfirmed: false };

async function corpusScan(): Promise<{ tree: SourceTree; scan: ScanResult }> {
  const tree = listSourceTree(
    'archive',
    queryCorpusMailboxes().map(({ path, bytes }) => ({
      path,
      file: new File([bytes.slice()], path, { lastModified: 1 }),
    })),
  );
  return { tree, scan: await detectArchive(tree) };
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
    databases.push(db);
    return { kind: 'opened', db, storage: 'memory' };
  }

  function newSession(
    openDatabase: () => Promise<OpenedIndexDatabase> = () =>
      Promise.resolve(memoryDatabase()),
  ): IndexSession {
    return new IndexSession({
      openDatabase,
      indexer: {
        readers: { mbox: mboxReader },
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

  it('reports an index from a newer schema', async () => {
    const opened = memoryDatabase();
    if (opened.kind !== 'opened') throw new Error('unreachable');
    opened.db.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
      INSERT INTO meta VALUES ('schema_version', '2');`);
    const session = newSession(() => Promise.resolve(opened));

    await expect(session.open('archive')).resolves.toEqual({
      kind: 'newer-schema',
      found: 2,
      supported: 1,
    });
    expect(opened.db.isOpen()).toBe(false);
    expect(() => session.search(search)).toThrow('No index is open');
  });

  it('passes a locked outcome through', async () => {
    const session = newSession(() =>
      Promise.resolve({ kind: 'locked', reason: 'held' }),
    );

    await expect(session.open('archive')).resolves.toEqual({
      kind: 'locked',
      reason: 'held',
    });
    expect(() => session.search(search)).toThrow('No index is open');
  });

  it('rejects the calls that need an index when none is open', async () => {
    const session = newSession();
    const { tree, scan } = await corpusScan();
    session.useScan(tree, scan);

    await expect(session.startIndex(unconfirmed, silent)).rejects.toThrow(
      'No index is open',
    );
    expect(() => session.listFolders({ includeDeleted: false })).toThrow(
      'No index is open',
    );
  });

  it('indexes the scanned folder and searches it', async () => {
    const session = newSession();
    const { tree, scan } = await corpusScan();
    await session.open('archive');
    session.useScan(tree, scan);

    const outcome = await session.startIndex(unconfirmed, silent);

    expect(outcome).toMatchObject({
      kind: 'finished',
      summary: { status: 'completed' },
    });
    expect(session.search(search).total).toBe(7);
    expect(
      session.search({ ...search, limit: 2, withTotal: false }).total,
    ).toBeUndefined();
    expect(session.listFolders({ includeDeleted: false })).toEqual([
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

  it('needs a scan before indexing', async () => {
    const session = newSession();
    await session.open('archive');

    await expect(session.startIndex(unconfirmed, silent)).rejects.toThrow(
      'No folder has been scanned',
    );
  });

  it('does not index a scan made before the last open into another archive', async () => {
    const session = newSession();
    const { tree, scan } = await corpusScan();
    session.useScan(tree, scan);
    await session.open('a');
    await session.startIndex(unconfirmed, silent);
    await session.open('b');

    await expect(session.startIndex(unconfirmed, silent)).rejects.toThrow(
      'No folder has been scanned',
    );
    expect(session.search(search).total).toBe(0);
  });

  it('uses a scan made after the open', async () => {
    const session = newSession();
    const { tree, scan } = await corpusScan();
    await session.open('a');
    session.useScan(tree, scan);

    await expect(
      session.startIndex(unconfirmed, silent),
    ).resolves.toMatchObject({ kind: 'finished' });
  });

  it('asks before indexing a large archive in memory', async () => {
    const session = newSession();
    const { tree, scan } = await corpusScan();
    await session.open('archive');
    session.useScan(tree, {
      ...scan,
      counts: { ...scan.counts, mailboxBytes: 1_000_000_001 },
    });

    await expect(session.startIndex(unconfirmed, silent)).resolves.toEqual({
      kind: 'needs-memory-confirmation',
      mailboxBytes: 1_000_000_001,
    });
    expect(session.search(search).total).toBe(0);
    await expect(
      session.startIndex({ indexInMemoryConfirmed: true }, silent),
    ).resolves.toMatchObject({ kind: 'finished' });
  });

  it('indexes a large archive on disk without asking', async () => {
    const session = newSession(() =>
      Promise.resolve({ ...memoryDatabase(), storage: 'opfs-sahpool' }),
    );
    const { tree, scan } = await corpusScan();
    await session.open('archive');
    session.useScan(tree, {
      ...scan,
      counts: { ...scan.counts, mailboxBytes: 1_000_000_001 },
    });

    await expect(
      session.startIndex(unconfirmed, silent),
    ).resolves.toMatchObject({ kind: 'finished' });
  });

  it('reports already-running for a second start', async () => {
    const session = newSession();
    const { tree, scan } = await corpusScan();
    await session.open('archive');
    session.useScan(tree, scan);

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
    const { tree, scan } = await corpusScan();
    await session.open('archive');
    session.useScan(tree, scan);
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
    const { tree, scan } = await corpusScan();
    await session.open('archive');
    session.useScan(tree, scan);
    const totals: number[] = [];

    await session.startIndex(unconfirmed, ({ total }: IndexProgress) => {
      if (total.sourcesDone === 0) return;
      totals.push(session.search(search).total ?? -1);
    });

    expect(totals.length).toBeGreaterThan(0);
    expect(totals[0]).toBeGreaterThan(0);
    expect(totals.every((total) => total >= 0 && total <= 7)).toBe(true);
    expect(session.search(search).total).toBe(7);
  });

  it('opening another archive cancels the running index', async () => {
    const session = newSession();
    const { tree, scan } = await corpusScan();
    await session.open('a');
    session.useScan(tree, scan);
    let reopened: Promise<unknown> | undefined;

    const outcome = await session.startIndex(unconfirmed, () => {
      reopened ??= session.open('b');
    });
    await reopened;

    expect(outcome).toMatchObject({
      kind: 'finished',
      summary: { status: 'cancelled' },
    });
    expect(session.search(search).total).toBe(0);
  });

  it('closes the previous database when another archive opens', async () => {
    const first = memoryDatabase();
    const second = memoryDatabase();
    const queue = [first, second];
    const session = newSession(() => Promise.resolve(queue.shift()!));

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
      return queue.shift()!;
    });

    await Promise.all([session.open('a'), session.open('b')]);

    expect(first.kind === 'opened' && first.db.isOpen()).toBe(false);
    expect(second.kind === 'opened' && second.db.isOpen()).toBe(true);
    expect(session.search(search).total).toBe(0);
  });

  it('keeps opening after an open failed', async () => {
    const queue = [new Error('boom'), memoryDatabase()];
    const session = newSession(() => {
      const next = queue.shift()!;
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
    const { tree, scan } = await corpusScan();
    await session.open('a');
    session.useScan(tree, scan);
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
    session.useScan(first, await detectArchive(first));
    await session.startIndex(unconfirmed, silent);
    const before = session.search(search).total;

    const unreadable = listSourceTree(
      'archive',
      filesOf(mailboxes[0].path).slice(0, 2),
      [mailboxes[2].path.slice(0, mailboxes[2].path.lastIndexOf('/'))],
    );
    session.useScan(unreadable, await detectArchive(unreadable));
    await session.startIndex(unconfirmed, silent);

    expect(session.search(search).total).toBe(before);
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
      const { tree, scan } = await corpusScan();
      await session.open('archive');
      session.useScan(tree, scan);
      await session.startIndex(unconfirmed, silent);
      return session.search(search).total ?? -1;
    }

    it('keeps the index when only the scan could not list it', async () => {
      const session = newSession();
      const before = await indexedTotal(session);

      const tree = failingOnWalks([1]);
      session.useScan(tree, await detectArchive(tree));
      await session.startIndex(unconfirmed, silent);

      expect(session.search(search).total).toBe(before);
    });

    it('keeps the index when resuming after a scan that could not list it', async () => {
      const session = newSession();
      const before = await indexedTotal(session);

      const tree = failingOnWalks([1, 2]);
      session.useScan(tree, await detectArchive(tree));
      await session.startIndex(unconfirmed, silent);
      await session.startIndex(unconfirmed, silent);

      expect(session.search(search).total).toBe(before);
    });
  });

  it('returns folder counts a caller can change without touching the cache', async () => {
    const session = newSession();
    const { tree, scan } = await corpusScan();
    await session.open('archive');
    session.useScan(tree, scan);
    await session.startIndex(unconfirmed, silent);

    const counts = session.listFolders({ includeDeleted: false });
    counts[0].messages = 99;
    counts.pop();

    expect(session.listFolders({ includeDeleted: false })).toHaveLength(3);
    expect(session.listFolders({ includeDeleted: false })[0].messages).toBe(2);
  });

  it('caches folder counts until the next index run finishes', async () => {
    const opened = memoryDatabase();
    if (opened.kind !== 'opened') throw new Error('unreachable');
    const session = newSession(() => Promise.resolve(opened));
    const { tree, scan } = await corpusScan();
    await session.open('archive');
    session.useScan(tree, scan);
    await session.startIndex(unconfirmed, silent);
    const folders = () => session.listFolders({ includeDeleted: false });
    const before = folders();

    opened.db.exec('UPDATE message SET is_deleted = 1');

    expect(folders()).toEqual(before);
    expect(session.listFolders({ includeDeleted: true })).not.toEqual(before);
    await session.startIndex(unconfirmed, silent);
    expect(folders()).toEqual([]);
  });
});
