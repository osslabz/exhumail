import * as Comlink from 'comlink';
import { detectArchive } from '../../src/core/archive/detectArchive.ts';
import { indexArchive } from '../../src/core/index/indexer.ts';
import { collectMailboxFiles } from '../../src/core/index/mailboxFiles.ts';
import type { MailboxFile } from '../../src/core/index/types.ts';
import { contentHash } from '../../src/core/parse/contentHash.ts';
import { messageContent } from '../../src/core/parse/messageContent.ts';
import { parseMessage } from '../../src/core/parse/parseMessage.ts';
import { MAILBOX_FORMATS } from '../../src/core/readers/mailboxFormats.ts';
import { initSqliteModule } from '../../src/worker/sqliteModule.ts';
import { listSourceTree } from '../../src/core/source/sourceTree.ts';
import type { PickedFolder } from '../../src/worker/api.ts';
import { openIndexDatabase } from '../../src/worker/indexDatabase.ts';
import {
  installStoragePool,
  STORAGE_POOL_NAME,
} from '../../src/worker/storagePool.ts';
import { prepareBenchSchema } from './benchSchema.ts';
import type {
  ChromiumAttribution,
  ReindexReport,
} from './chromiumAttribution.ts';
import { mboxFile, simpleMessage, type Eol } from '../fixtures/mbox.ts';
import { Stopwatch, timedFormats, timeStoreMethod } from './timing.ts';

const REINDEXED_BOXES = ['Box-01', 'Box-10', 'Box-20'];
const APPENDED_MESSAGE_DATE = new Date(Date.UTC(2025, 0, 1));

/** Matches the generator: odd boxes use CRLF, even boxes LF. */
function boxEol(box: string): Eol {
  return Number(box.slice('Box-'.length)) % 2 === 0 ? 'lf' : 'crlf';
}

type IndexDeps = Parameters<typeof indexArchive>[1];

function assertIndexed(
  summary: Awaited<ReturnType<typeof indexArchive>>,
): void {
  const failed = summary.mailboxes.filter(
    ({ outcome }) => outcome === 'failed' || outcome === 'cancelled',
  );
  if (failed.length > 0) {
    throw new Error(
      `Indexing failed for ${failed.map(({ path }) => path).join(', ')}`,
    );
  }
}

function countFtsTriRows(db: IndexDeps['db']): number {
  return db.selectValue('SELECT COUNT(*) FROM fts_tri_docsize') as number;
}

/** The box's bytes plus one new message in the box's own line ending. */
async function withAppendedMessage(
  source: MailboxFile,
  eol: Eol,
): Promise<Blob> {
  const appended = mboxFile([
    {
      dialect: 'dash-date',
      eol,
      envelopeDate: APPENDED_MESSAGE_DATE,
      message: simpleMessage({
        from: 'appended@example.com',
        to: 'reader@example.com',
        subject: 'Appended message',
        date: APPENDED_MESSAGE_DATE,
        messageId: '<appended@example.com>',
        body: 'One message the mail client added after the first index.',
      }),
    },
  ]);
  const original = await (await source.blob()).arrayBuffer();
  return new Blob([original, appended.slice()]);
}

/** The reader pass over the box plus the content and hash step per message, without the store. */
async function readAndHash(
  source: MailboxFile,
  deps: IndexDeps,
): Promise<number> {
  const blob = await source.blob();
  const start = performance.now();
  for await (const raw of MAILBOX_FORMATS[source.format].reader.read(blob)) {
    await contentHash(messageContent(raw.bytes, source.format), deps.hash);
  }
  return (performance.now() - start) / 1000;
}

/**
 * Indexes the box with one message appended and everything else unchanged. Afterwards the box
 * is indexed again from its original bytes, untimed, so the next row starts from an index
 * whose stored size and modification time match the original archive.
 */
async function reindexAppendedBox(
  deps: IndexDeps,
  sources: readonly MailboxFile[],
  box: string,
): Promise<ReindexReport> {
  const original = sources.find((source) => source.path.endsWith(`/${box}`));
  if (original === undefined) throw new Error(`No mailbox ${box}`);
  const grown = await withAppendedMessage(original, boxEol(box));
  const appended: MailboxFile = {
    ...original,
    size: grown.size,
    lastModified: original.lastModified + 1,
    blob: () => Promise.resolve(grown),
  };
  const withAppended = sources.map((source) =>
    source === original ? appended : source,
  );

  let parsedMessages = 0;
  const countingDeps: IndexDeps = {
    ...deps,
    parse: (content) => {
      parsedMessages += 1;
      return deps.parse(content);
    },
  };
  const ftsTriRowsBefore = countFtsTriRows(deps.db);
  const start = performance.now();
  assertIndexed(await indexArchive(withAppended, countingDeps));
  const totalSeconds = (performance.now() - start) / 1000;
  const ftsTriRowsAfter = countFtsTriRows(deps.db);
  if (parsedMessages !== 1 || ftsTriRowsAfter !== ftsTriRowsBefore + 1) {
    throw new Error(
      `Re-indexing ${box} parsed ${parsedMessages} messages and added ${ftsTriRowsAfter - ftsTriRowsBefore} fts_tri rows, expected 1 and 1`,
    );
  }
  const readAndHashSeconds = await readAndHash(appended, deps);

  assertIndexed(await indexArchive(sources, deps));
  return {
    path: original.path,
    totalSeconds,
    readAndHashSeconds,
    parsedMessages,
    ftsTriRowsBefore,
    ftsTriRowsAfter,
  };
}

/**
 * Indexes the picked folder on OPFS in this worker with every stage timed, then re-indexes
 * single mailboxes with one message appended. The product worker would hold the same
 * pool, so this runs in a page of its own.
 */
async function attribute(folder: PickedFolder): Promise<ChromiumAttribution> {
  const sqlite3 = await initSqliteModule();
  const installed = await installStoragePool(sqlite3, STORAGE_POOL_NAME);
  if (installed.status.mode !== 'opfs-sahpool') {
    throw new Error(`Storage is ${installed.status.mode}, not opfs-sahpool`);
  }
  const opened = await openIndexDatabase(sqlite3, installed, 'attribution');
  if (opened.kind !== 'opened')
    throw new Error('reason' in opened ? opened.reason : opened.kind);
  const { db } = opened;
  try {
    prepareBenchSchema(db);
    const tree = listSourceTree(folder.rootName, folder.files);
    const { scan } = await detectArchive(tree);
    const { mailboxes: sources } = await collectMailboxFiles(
      tree,
      scan.mailboxes,
      scan.unreadablePaths,
      scan.unlistedPaths,
    );

    const reading = new Stopwatch();
    const parsing = new Stopwatch();
    const hashing = new Stopwatch();
    const writing = new Stopwatch();
    const deps: IndexDeps = {
      db,
      formats: timedFormats(MAILBOX_FORMATS, reading),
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
      reindex.push(await reindexAppendedBox(deps, sources, box));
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
