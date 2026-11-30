import * as Comlink from 'comlink';
import { detectArchive } from '../core/archive/detectArchive';
import { initSqliteModule } from '../core/search/sqliteModule';
import { listSourceTree, type SourceTree } from '../core/source/sourceTree';
import type { AppWorkerApi, FolderSource } from './api';
import { directorySourceTree } from './source/directorySourceTree';
import { installStoragePool } from './storagePool';

async function startStorage() {
  return installStoragePool(await initSqliteModule());
}

// The pool stays installed for the worker's lifetime: M3 opens the index database on it.
let storage: ReturnType<typeof startStorage> | undefined;

function sourceTreeOf(source: FolderSource): SourceTree {
  return source.kind === 'handle'
    ? directorySourceTree(source.handle)
    : listSourceTree(
        source.rootName,
        source.files,
        source.unreadableDirectories,
      );
}

const api: AppWorkerApi = {
  async initStorage() {
    storage ??= startStorage();
    return (await storage).status;
  },
  scanFolder: (source) => detectArchive(sourceTreeOf(source)),
};

Comlink.expose(api);
