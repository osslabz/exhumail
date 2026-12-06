import * as Comlink from 'comlink';
import { detectArchive } from '../core/archive/detectArchive';
import { describeErrorForLog, EngineLoadError } from '../core/errors';
import { parseMessage } from '../core/parse/parseMessage';
import { MAILBOX_FORMATS } from '../core/readers/mailboxFormats';
import { initSqliteModule } from './sqliteModule';
import { listSourceTree, type SourceTree } from '../core/source/sourceTree';
import type { AppWorkerApi, FolderSource } from './api';
import { openIndexDatabase, removeIndexDatabase } from './indexDatabase';
import { IndexSession } from './indexSession';
import { relayProgress, type PageProgress } from './progressRelay';
import { directorySourceTree } from './source/directorySourceTree';
import {
  relayBlobReads,
  workerReadsBlobs,
  type FileReadMode,
  type ReadBlob,
} from './source/fileReads';
import { startOnce } from './startOnce';
import { installStoragePool, STORAGE_POOL_NAME } from './storagePool';
import { transferMessage } from './transferMessage';

async function startStorage() {
  const sqlite3 = await initSqliteModule().catch((error: unknown) => {
    throw new EngineLoadError(describeErrorForLog(error), { cause: error });
  });
  return { sqlite3, ...(await installStoragePool(sqlite3, STORAGE_POOL_NAME)) };
}

// The pool stays installed for the worker lifetime: the index database lives on it.
const storage = startOnce(startStorage);

// `scanFolder` waits for it so a scan sent at start reads the right way.
let fileReadsReady: Promise<unknown> = Promise.resolve();

function sourceTreeOf(source: FolderSource): SourceTree {
  return source.kind === 'handle'
    ? directorySourceTree(source.handle)
    : listSourceTree(
        source.rootName,
        source.files,
        source.unreadableDirectories,
      );
}

async function chooseFileReads(
  sample: Blob,
  remote: Comlink.Remote<ReadBlob>,
): Promise<FileReadMode> {
  if (await workerReadsBlobs(sample)) {
    remote[Comlink.releaseProxy]();
    return 'worker';
  }
  relayBlobReads(remote);
  return 'main-thread';
}

const session = new IndexSession({
  openDatabase: async (archiveId, options) => {
    const installed = await storage();
    return openIndexDatabase(installed.sqlite3, installed, archiveId, options);
  },
  removeDatabase: async (archiveId) =>
    removeIndexDatabase(await storage(), archiveId),
  indexer: {
    formats: MAILBOX_FORMATS,
    parse: parseMessage,
    hash: (data) => crypto.subtle.digest('SHA-256', data),
  },
});

const api: AppWorkerApi = {
  setUpFileReads(sample, readBlob) {
    const mode = chooseFileReads(
      sample,
      readBlob as unknown as Comlink.Remote<ReadBlob>,
    );
    fileReadsReady = mode;
    return mode;
  },
  async initStorage() {
    return (await storage()).status;
  },
  async scanFolder(source, archiveId) {
    await fileReadsReady;
    const tree = sourceTreeOf(source);
    const detected = await detectArchive(tree);
    session.useScan(tree, detected, archiveId);
    return detected.scan;
  },
  assignScan: (archiveId) => Promise.resolve(session.assignScan(archiveId)),
  openIndex: (archiveId, options) => session.open(archiveId, options),
  async startIndex(options, onProgress) {
    const remote = onProgress as unknown as PageProgress;
    try {
      return await session.startIndex(options, relayProgress(remote));
    } finally {
      remote[Comlink.releaseProxy]();
    }
  },
  cancelIndex: () => session.cancelIndex(),
  search: (archiveId, request) =>
    Promise.resolve(session.search(archiveId, request)),
  listFolders: (archiveId, options) =>
    Promise.resolve(session.listFolders(archiveId, options)),
  getMessage: async (archiveId, messageId) =>
    transferMessage(await session.getMessage(archiveId, messageId)),
  getRawMessage: (archiveId, messageId) =>
    session.getRawMessage(archiveId, messageId),
  getIndexReport: (archiveId) =>
    Promise.resolve(session.getIndexReport(archiveId)),
  closeArchive: () => session.close(),
  removeArchiveIndex: (archiveId) => session.removeIndex(archiveId),
};

Comlink.expose(api);
