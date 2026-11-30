import type { Database } from '@sqlite.org/sqlite-wasm';
import { exceedsMemoryModeLimit, type ScanResult } from '../core/archive/model';
import { SchemaVersionError } from '../core/errors';
import { indexArchive, type IndexerDeps } from '../core/index/indexer';
import { collectIndexSources } from '../core/index/indexSources';
import { migrate } from '../core/index/schema';
import type { IndexProgress, IndexRunSummary } from '../core/index/types';
import { listFolderCounts, type FolderCount } from '../core/query/folderCounts';
import {
  searchMessages,
  type SearchRequest,
  type SearchResponse,
} from '../core/query/searchMessages';
import type { SourceTree } from '../core/source/sourceTree';
import type { OpenedIndexDatabase } from './indexDatabase';

export type OpenIndexOutcome =
  | { kind: 'opened'; storage: 'opfs-sahpool' | 'memory'; messageCount: number }
  | { kind: 'locked'; reason: string }
  | { kind: 'newer-schema'; found: number; supported: number };

export interface StartIndexOptions {
  indexInMemoryConfirmed: boolean;
}

export type IndexOutcome =
  | { kind: 'finished'; summary: IndexRunSummary }
  | { kind: 'needs-memory-confirmation'; mailboxBytes: number }
  | { kind: 'already-running' };

export interface IndexSessionDeps {
  openDatabase(archiveId: string): Promise<OpenedIndexDatabase>;
  indexer: Omit<IndexerDeps, 'db'>;
}

interface OpenIndex {
  db: Database;
  storage: 'opfs-sahpool' | 'memory';
  // Counting folders takes about 0.6 s at 0.5M messages, so it happens once per open and index run.
  folderCounts: Map<boolean, FolderCount[]>;
}

interface ScannedFolder {
  tree: SourceTree;
  scan: ScanResult;
}

interface RunningIndex {
  abort: AbortController;
  settled: Promise<void>;
}

export class IndexSession {
  private index: OpenIndex | undefined;
  private folder: ScannedFolder | undefined;
  private folderIsFresh = false;
  private running: RunningIndex | undefined;
  private lastOpen: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: IndexSessionDeps) {}

  // Opens run one after another, so two of them can never leave a database handle behind.
  open(archiveId: string): Promise<OpenIndexOutcome> {
    const opening = this.lastOpen.then(() => this.openNow(archiveId));
    this.lastOpen = opening.catch(() => undefined);
    return opening;
  }

  private async openNow(archiveId: string): Promise<OpenIndexOutcome> {
    // A scan from before this open may be of another folder, so only a fresh one carries over.
    if (!this.folderIsFresh) this.folder = undefined;
    this.folderIsFresh = false;
    await this.cancelIndex();
    this.index?.db.close();
    this.index = undefined;
    const opened = await this.deps.openDatabase(archiveId);
    if (opened.kind === 'locked') return opened;
    try {
      migrate(opened.db);
    } catch (error) {
      opened.db.close();
      if (error instanceof SchemaVersionError) {
        return {
          kind: 'newer-schema',
          found: error.found,
          supported: error.supported,
        };
      }
      throw error;
    }
    this.index = {
      db: opened.db,
      storage: opened.storage,
      folderCounts: new Map(),
    };
    return {
      kind: 'opened',
      storage: opened.storage,
      messageCount: opened.db.selectValue(
        'SELECT count(*) FROM message',
      ) as number,
    };
  }

  useScan(tree: SourceTree, scan: ScanResult): void {
    this.folder = { tree, scan };
    this.folderIsFresh = true;
  }

  async startIndex(
    options: StartIndexOptions,
    onProgress: (progress: IndexProgress) => void,
  ): Promise<IndexOutcome> {
    const index = this.requireIndex();
    const folder = this.folder;
    if (folder === undefined) throw new Error('No folder has been scanned');
    if (this.running) return { kind: 'already-running' };
    const { mailboxBytes } = folder.scan.counts;
    if (
      index.storage === 'memory' &&
      exceedsMemoryModeLimit(folder.scan.counts) &&
      !options.indexInMemoryConfirmed
    ) {
      return { kind: 'needs-memory-confirmation', mailboxBytes };
    }
    this.folderIsFresh = false;
    const abort = new AbortController();
    let markSettled!: () => void;
    const settled = new Promise<void>((resolve) => (markSettled = resolve));
    this.running = { abort, settled };
    try {
      const summary = await this.run(index, folder, abort.signal, onProgress);
      return { kind: 'finished', summary };
    } finally {
      this.running = undefined;
      markSettled();
    }
  }

  async cancelIndex(): Promise<void> {
    this.running?.abort.abort();
    await this.running?.settled;
  }

  search(request: SearchRequest): SearchResponse {
    return searchMessages(this.requireIndex().db, request);
  }

  listFolders({ includeDeleted }: { includeDeleted: boolean }): FolderCount[] {
    const index = this.requireIndex();
    let counts = index.folderCounts.get(includeDeleted);
    if (counts === undefined) {
      counts = listFolderCounts(index.db, { includeDeleted });
      index.folderCounts.set(includeDeleted, counts);
    }
    return counts.map((count) => ({ ...count }));
  }

  private async run(
    index: OpenIndex,
    { tree, scan }: ScannedFolder,
    signal: AbortSignal,
    onProgress: (progress: IndexProgress) => void,
  ): Promise<IndexRunSummary> {
    try {
      const { sources, walk } = await collectIndexSources(
        tree,
        scan.mailboxes,
        scan.unreadablePaths,
        scan.unlistedPaths,
      );
      return await indexArchive(
        sources,
        { db: index.db, ...this.deps.indexer },
        { signal, onProgress, walk },
      );
    } finally {
      index.folderCounts.clear();
    }
  }

  private requireIndex(): OpenIndex {
    if (this.index === undefined) throw new Error('No index is open');
    return this.index;
  }
}
