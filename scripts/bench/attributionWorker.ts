import * as Comlink from 'comlink';
import { detectArchive } from '../../src/core/archive/detectArchive.ts';
import { indexArchive } from '../../src/core/index/indexer.ts';
import { collectIndexSources } from '../../src/core/index/indexSources.ts';
import { migrate } from '../../src/core/index/schema.ts';
import type { IndexSource } from '../../src/core/index/types.ts';
import { parseMessage } from '../../src/core/parse/parseMessage.ts';
import { mboxReader } from '../../src/core/readers/mbox/mboxReader.ts';
import { tbbReader } from '../../src/core/readers/tbb/tbbReader.ts';
import { initSqliteModule } from '../../src/core/search/sqliteModule.ts';
import { listSourceTree } from '../../src/core/source/sourceTree.ts';
import type { PickedFolder } from '../../src/worker/api.ts';
import { openIndexDatabase } from '../../src/worker/indexDatabase.ts';
import { installStoragePool } from '../../src/worker/storagePool.ts';
import type {
  ChromiumAttribution,
  ReindexReport,
} from './chromiumAttribution.ts';
import { Stopwatch, timedReader, timeStoreMethod } from './timing.ts';

const REINDEXED_BOXES = ['Box-01', 'Box-10', 'Box-20'];

type IndexDeps = Parameters<typeof indexArchive>[1];

function assertIndexed(
  summary: Awaited<ReturnType<typeof indexArchive>>,
): void {
  const failed = summary.sources.filter(
    ({ outcome }) => outcome === 'failed' || outcome === 'cancelled',
  );
  if (failed.length > 0) {
    throw new Error(
      `Indexing failed for ${failed.map(({ path }) => path).join(', ')}`,
    );
  }
}

/** A changed modification time makes the indexer clear the source and read it again. */
async function reindexChangedBox(
  deps: IndexDeps,
  sources: readonly IndexSource[],
  box: string,
): Promise<ReindexReport> {
  const path = sources.find((source) => source.path.endsWith(`/${box}`))?.path;
  if (path === undefined) throw new Error(`No mailbox ${box}`);
  const changed = sources.map((source) =>
    source.path === path
      ? { ...source, lastModified: source.lastModified + 1 }
      : source,
  );

  const prepareSource = new Stopwatch();
  const deleteFtsTri = new Stopwatch();
  let deleteFtsTriCalls = 0;
  const { db } = deps;
  const originalExec = db.exec.bind(db) as (arg: unknown) => unknown;
  const restorePrepareSource = timeStoreMethod('prepareSource', prepareSource);
  // clearSource passes the statement as a plain string, the others as an options object.
  db.exec = ((arg: unknown) => {
    const begin = performance.now();
    try {
      return originalExec(arg);
    } finally {
      if (typeof arg === 'string' && arg.startsWith('DELETE FROM fts_tri')) {
        deleteFtsTriCalls += 1;
        deleteFtsTri.add(performance.now() - begin);
      }
    }
  }) as typeof db.exec;
  const start = performance.now();
  try {
    assertIndexed(await indexArchive(changed, deps));
    if (deleteFtsTriCalls === 0) {
      throw new Error(
        'No DELETE FROM fts_tri statement ran, so its timing is not measured',
      );
    }
  } finally {
    restorePrepareSource();
    db.exec = originalExec as typeof db.exec;
  }
  return {
    path,
    prepareSourceSeconds: prepareSource.seconds,
    deleteFtsTriSeconds: deleteFtsTri.seconds,
    totalSeconds: (performance.now() - start) / 1000,
  };
}

/**
 * Indexes the picked folder on OPFS in this worker with every stage timed, then re-indexes
 * single mailboxes whose modification time changed. The product worker would hold the same
 * pool, so this runs in a page of its own.
 */
async function attribute(folder: PickedFolder): Promise<ChromiumAttribution> {
  const sqlite3 = await initSqliteModule();
  const installed = await installStoragePool(sqlite3);
  if (installed.status.mode !== 'opfs-sahpool') {
    throw new Error(`Storage is ${installed.status.mode}, not opfs-sahpool`);
  }
  const opened = await openIndexDatabase(sqlite3, installed, 'attribution');
  if (opened.kind !== 'opened') throw new Error(opened.reason);
  const { db } = opened;
  try {
    migrate(db);
    const tree = listSourceTree(folder.rootName, folder.files);
    const scan = await detectArchive(tree);
    const { sources } = await collectIndexSources(tree, scan.mailboxes);

    const reading = new Stopwatch();
    const parsing = new Stopwatch();
    const hashing = new Stopwatch();
    const writing = new Stopwatch();
    const deps: IndexDeps = {
      db,
      readers: {
        mbox: timedReader(mboxReader, reading),
        tbb: timedReader(tbbReader, reading),
      },
      parse: (content) => parsing.time(() => parseMessage(content)),
      hash: (data) => hashing.time(() => crypto.subtle.digest('SHA-256', data)),
    };

    const restoreWriteBatch = timeStoreMethod('writeBatch', writing);
    const start = performance.now();
    try {
      assertIndexed(await indexArchive(sources, deps));
    } finally {
      restoreWriteBatch();
    }
    const totalSeconds = (performance.now() - start) / 1000;

    const reindex: ReindexReport[] = [];
    for (const box of REINDEXED_BOXES) {
      reindex.push(await reindexChangedBox(deps, sources, box));
    }
    return {
      indexing: {
        totalSeconds,
        readSeconds: reading.seconds,
        parseSeconds: parsing.seconds,
        hashSeconds: hashing.seconds,
        writeSeconds: writing.seconds,
        unattributedSeconds:
          totalSeconds -
          reading.seconds -
          parsing.seconds -
          hashing.seconds -
          writing.seconds,
      },
      reindex,
    };
  } finally {
    db.close();
  }
}

export interface AttributionWorkerApi {
  attribute(folder: PickedFolder): Promise<ChromiumAttribution>;
}

Comlink.expose({ attribute } satisfies AttributionWorkerApi);
