import type { Database } from '@sqlite.org/sqlite-wasm';
import type { DetectedArchive } from '../core/archive/detectArchive';
import { exceedsMemoryModeLimit, type ScanResult } from '../core/archive/model';
import {
  describeError,
  ExhumailError,
  MessageParseError,
  SchemaVersionError,
} from '../core/errors';
import { indexArchive, type IndexerDeps } from '../core/index/indexer';
import {
  collectMailboxFiles,
  pairMailboxFiles,
  type CollectedMailboxFiles,
} from '../core/index/mailboxFiles';
import { LOCATION_FLAG } from '../core/index/locationFlags';
import { readIndexReport, type IndexReport } from '../core/index/indexReport';
import { prepareSchema } from '../core/index/schema';
import type {
  IndexProgress,
  IndexRunSummary,
  MailboxFile,
} from '../core/index/types';
import {
  loadMessageBytes,
  type LoadedMessageBytes,
} from '../core/message/loadMessageBytes';
import {
  readMessageLocations,
  type StoredMessageLocations,
} from '../core/message/messageLocations';
import {
  decodeRawMessage,
  RAW_SOURCE_LIMIT,
} from '../core/parse/decodeRawMessage';
import { readMessage } from '../core/parse/readMessage';
import { listFolderCounts, type FolderCount } from '../core/query/folderCounts';
import {
  buildHitList,
  hitListKey,
  pageOfHitList,
  searchMessages,
  type HitList,
  type SearchRequest,
  type SearchResponse,
} from '../core/query/searchMessages';
import {
  SQLITE_FULL,
  SQLITE_IOERR,
  SQLITE_NOMEM,
  sqlitePrimaryCode,
} from '../core/sqliteResultCodes';
import type {
  ByteSource,
  SourceEntry,
  SourceTree,
} from '../core/source/sourceTree';
import type { LocationInfo, MessageOutcome, RawMessageOutcome } from './api';
import type {
  OpenedIndexDatabase,
  OpenIndexOptions,
  RemoveIndexOutcome,
} from './indexDatabase';
import type { StorageMode } from './storagePool';

export type OpenIndexOutcome =
  | { kind: 'opened'; storage: StorageMode; messageCount: number }
  | { kind: 'locked'; reason: string }
  | { kind: 'missing' }
  | { kind: 'newer-schema'; found: number; supported: number };

type PreparedIndexDatabase =
  | OpenedIndexDatabase
  | Extract<OpenIndexOutcome, { kind: 'newer-schema' }>
  | { kind: 'outdated' };

export class OtherArchiveOpenError extends ExhumailError {
  // Class names are mangled in the production bundle; the literal still matches across the worker boundary.
  override readonly name = 'OtherArchiveOpenError';

  constructor() {
    super('Another archive is open');
  }
}

export interface StartIndexOptions {
  indexInMemoryConfirmed: boolean;
}

export type IndexOutcome =
  | { kind: 'finished'; summary: IndexRunSummary }
  | { kind: 'needs-memory-confirmation'; mailboxBytes: number }
  | { kind: 'already-running' }
  | { kind: 'write-failed'; reason: string };

export interface IndexSessionDeps {
  openDatabase(
    archiveId: string,
    options: OpenIndexOptions,
  ): Promise<OpenedIndexDatabase>;
  removeDatabase(archiveId: string): Promise<RemoveIndexOutcome>;
  indexer: Omit<IndexerDeps, 'db'>;
}

interface OpenIndex {
  archiveId: string;
  db: Database;
  storage: StorageMode;
  // Counting folders takes about 0.6 s at 0.5M messages, so it happens once per open and index run.
  folderCounts: Map<boolean, FolderCount[]>;
}

interface ScannedFolder {
  /** The archive the scan belongs to: the one it was made for, unless `assignScan` gave it to another. */
  archiveId: string;
  tree: SourceTree;
  scan: ScanResult;
  /** The scan's walk, kept until an index run starts or is declined; later runs walk again to see changed files. */
  scanEntries: readonly SourceEntry[] | undefined;
}

interface RunningIndex {
  abort: AbortController;
  settled: Promise<void>;
}

// The sqlite-wasm error classes are only reachable through an initialised module, which the session never holds.
function isWriteFailure(error: unknown): boolean {
  if (error instanceof Error && error.name === 'WasmAllocError') return true;
  const code = sqlitePrimaryCode(error);
  return (
    code !== undefined &&
    [SQLITE_FULL, SQLITE_IOERR, SQLITE_NOMEM].includes(code)
  );
}

function describeLocations(
  stored: StoredMessageLocations,
  shown?: LoadedLocation,
): LocationInfo[] {
  return stored.locations.map((location) => ({
    id: location.id,
    folderPath: location.folderPath,
    deleted: (location.flags & LOCATION_FLAG.deleted) !== 0,
    listed: location.listed,
    shown: location === shown,
  }));
}

type LoadedLocation = Extract<
  LoadedMessageBytes,
  { kind: 'loaded' }
>['location'];

// A mailbox the scan no longer holds reads as shrunk, which `loadMessageBytes` reports as stale.
const LOST_MAILBOX: ByteSource = {
  size: 0,
  slice: () => LOST_MAILBOX,
  arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
};

function mailboxMapOf(mailboxes: MailboxFile[]): Map<string, MailboxFile> {
  return new Map(mailboxes.map((mailbox) => [mailbox.path, mailbox]));
}

function collectFrom({
  tree,
  scan,
  scanEntries,
}: ScannedFolder): Promise<CollectedMailboxFiles> {
  if (scanEntries !== undefined) {
    return Promise.resolve(
      pairMailboxFiles(
        scanEntries,
        scan.mailboxes,
        scan.unreadablePaths,
        scan.unlistedPaths,
      ),
    );
  }
  return collectMailboxFiles(
    tree,
    scan.mailboxes,
    scan.unreadablePaths,
    scan.unlistedPaths,
  );
}

export class IndexSession {
  private index: OpenIndex | undefined;
  private folder: ScannedFolder | undefined;
  private folderIsFresh = false;
  // Memoised, so reads after a scan collect the mailboxes once.
  private mailboxes: Promise<Map<string, MailboxFile>> | undefined;
  private running: RunningIndex | undefined;
  // Later pages of a query read from this list; every change to the index or the open archive drops it.
  private hitList: HitList | undefined;
  /** The key of the last request that asked for a total, whose pages may read from `hitList`. */
  private generationKey: string | undefined;
  private lastLifecycleChange: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: IndexSessionDeps) {}

  // Opens and closes run one after another, so two of them can never leave a database handle behind.
  open(
    archiveId: string,
    options: OpenIndexOptions = {},
  ): Promise<OpenIndexOutcome> {
    return this.inLifecycleOrder(() => this.openNow(archiveId, options));
  }

  close(): Promise<void> {
    return this.inLifecycleOrder(() => this.closeNow());
  }

  /** In lifecycle order: closes the open index (cancelling a running one) and forgets the folder, then removes the database. */
  removeIndex(archiveId: string): Promise<RemoveIndexOutcome> {
    return this.inLifecycleOrder(async () => {
      await this.closeNow();
      return this.deps.removeDatabase(archiveId);
    });
  }

  private inLifecycleOrder<T>(change: () => Promise<T>): Promise<T> {
    const changing = this.lastLifecycleChange.then(change);
    this.lastLifecycleChange = changing.catch(() => undefined);
    return changing;
  }

  private async closeNow(): Promise<void> {
    await this.closeIndex();
    this.forgetFolder();
  }

  private async closeIndex(): Promise<void> {
    await this.cancelIndex();
    this.forgetHitList();
    this.index?.db.close();
    this.index = undefined;
  }

  private forgetHitList(): void {
    this.hitList = undefined;
    this.generationKey = undefined;
  }

  private forgetFolder(): void {
    this.folder = undefined;
    this.folderIsFresh = false;
    this.mailboxes = undefined;
  }

  private async openNow(
    archiveId: string,
    options: OpenIndexOptions,
  ): Promise<OpenIndexOutcome> {
    // A scan from before this open may be of another folder, so only a fresh one carries over.
    if (!this.folderIsFresh) this.forgetFolder();
    this.folderIsFresh = false;
    try {
      return await this.replaceIndex(archiveId, options);
    } finally {
      // Nothing reads the scan without an open index, and the next open would drop it anyway.
      if (this.index === undefined) this.forgetFolder();
    }
  }

  /** Closes the open index and opens the one of `archiveId`, rebuilding it when outdated. */
  private async replaceIndex(
    archiveId: string,
    options: OpenIndexOptions,
  ): Promise<OpenIndexOutcome> {
    await this.closeIndex();
    let opened = await this.openPrepared(archiveId, options);
    if (opened.kind === 'outdated') {
      const removed = await this.deps.removeDatabase(archiveId);
      if (removed.kind === 'locked') return removed;
      if (options.existingOnly) return { kind: 'missing' };
      opened = await this.openPrepared(archiveId, options);
      if (opened.kind === 'outdated') {
        throw new Error('The index could not be rebuilt');
      }
    }
    if (opened.kind !== 'opened') return opened;
    this.index = {
      archiveId,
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

  /** Opens the database with a current schema; the handle is closed for any other outcome. */
  private async openPrepared(
    archiveId: string,
    options: OpenIndexOptions,
  ): Promise<PreparedIndexDatabase> {
    const opened = await this.deps.openDatabase(archiveId, options);
    if (opened.kind !== 'opened') return opened;
    try {
      if (prepareSchema(opened.db) === 'current') return opened;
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
    opened.db.close();
    return { kind: 'outdated' };
  }

  useScan(
    tree: SourceTree,
    detected: DetectedArchive,
    archiveId: string,
  ): void {
    this.folder = {
      archiveId,
      tree,
      scan: detected.scan,
      // A scan without a mailbox starts no run, which is what releases the entries.
      scanEntries:
        detected.scan.mailboxes.length > 0 ? detected.entries : undefined,
    };
    this.folderIsFresh = true;
    this.mailboxes = undefined;
  }

  /** Throws `Error('No fresh scan to assign')` unless a scan arrived since the last open or run. */
  assignScan(archiveId: string): void {
    if (this.folder === undefined || !this.folderIsFresh) {
      throw new Error('No fresh scan to assign');
    }
    this.folder.archiveId = archiveId;
  }

  async startIndex(
    options: StartIndexOptions,
    onProgress: (progress: IndexProgress) => void,
  ): Promise<IndexOutcome> {
    const index = this.requireIndex();
    const folder = this.folder;
    if (folder === undefined) throw new Error('No folder has been scanned');
    if (folder.archiveId !== index.archiveId) {
      throw new Error('The scan belongs to another archive');
    }
    if (this.running) return { kind: 'already-running' };
    const { mailboxBytes } = folder.scan.counts;
    if (
      index.storage === 'memory' &&
      exceedsMemoryModeLimit(folder.scan.counts) &&
      !options.indexInMemoryConfirmed
    ) {
      // A declined run may never be confirmed, so its walk is not kept.
      folder.scanEntries = undefined;
      return { kind: 'needs-memory-confirmation', mailboxBytes };
    }
    this.folderIsFresh = false;
    const abort = new AbortController();
    let markSettled!: () => void;
    const settled = new Promise<void>((resolve) => (markSettled = resolve));
    this.running = { abort, settled };
    this.forgetHitList();
    try {
      const summary = await this.run(index, folder, abort.signal, onProgress);
      return { kind: 'finished', summary };
    } catch (error) {
      if (isWriteFailure(error)) {
        return { kind: 'write-failed', reason: describeError(error) };
      }
      throw error;
    } finally {
      this.running = undefined;
      this.forgetHitList();
      markSettled();
    }
  }

  async cancelIndex(): Promise<void> {
    this.running?.abort.abort();
    await this.running?.settled;
  }

  search(archiveId: string, request: SearchRequest): SearchResponse {
    const { db } = this.requireIndex(archiveId);
    // Committed batches change the hits between pages, so a list would go stale at once.
    if (this.running !== undefined) return searchMessages(db, request);
    const key = hitListKey(request);
    if (request.withTotal) {
      this.forgetHitList();
      const response = searchMessages(db, request);
      this.generationKey = key;
      return response;
    }
    if (key !== this.generationKey) return searchMessages(db, request);
    this.hitList ??= buildHitList(db, request);
    return {
      rows: pageOfHitList(db, this.hitList, request.offset, request.limit),
      warnings: this.hitList.warnings,
    };
  }

  listFolders(
    archiveId: string,
    { includeDeleted }: { includeDeleted: boolean },
  ): FolderCount[] {
    const index = this.requireIndex(archiveId);
    let counts = index.folderCounts.get(includeDeleted);
    if (counts === undefined) {
      counts = listFolderCounts(index.db, { includeDeleted });
      index.folderCounts.set(includeDeleted, counts);
    }
    return counts.map((count) => ({ ...count }));
  }

  getIndexReport(archiveId: string): IndexReport {
    return readIndexReport(this.requireIndex(archiveId).db);
  }

  async getMessage(
    archiveId: string,
    messageId: number,
  ): Promise<MessageOutcome> {
    const found = await this.loadBytes(archiveId, messageId);
    if (found === undefined) return { kind: 'not-found' };
    const { stored, loaded } = found;
    if (loaded.kind !== 'loaded') {
      return { ...loaded, locations: describeLocations(stored) };
    }
    const locations = describeLocations(stored, loaded.location);
    try {
      const message = await readMessage(loaded.bytes);
      // The list shows the indexed date, whose fallbacks lie outside the message bytes.
      if (message.date === undefined && stored.date !== null) {
        message.date = stored.date;
      }
      return { kind: 'loaded', message, content: loaded.bytes, locations };
    } catch (error) {
      if (!(error instanceof MessageParseError)) throw error;
      return {
        kind: 'parse-failed',
        reason: describeError(error),
        content: loaded.bytes,
        locations,
      };
    }
  }

  async getRawMessage(
    archiveId: string,
    messageId: number,
  ): Promise<RawMessageOutcome> {
    const found = await this.loadBytes(archiveId, messageId);
    if (found === undefined) return { kind: 'not-found' };
    const { loaded } = found;
    if (loaded.kind !== 'loaded') return loaded;
    return {
      kind: 'loaded',
      ...decodeRawMessage(loaded.raw, RAW_SOURCE_LIMIT),
      size: loaded.raw.length,
    };
  }

  private async loadBytes(
    archiveId: string,
    messageId: number,
  ): Promise<
    { stored: StoredMessageLocations; loaded: LoadedMessageBytes } | undefined
  > {
    const { db } = this.requireIndex(archiveId);
    const stored = readMessageLocations(db, messageId);
    if (stored === undefined) return undefined;
    const loaded = await loadMessageBytes(
      stored,
      (path) => this.openMailboxFile(archiveId, path),
      this.deps.indexer.hash,
    );
    return { stored, loaded };
  }

  private async openMailboxFile(
    archiveId: string,
    path: string,
  ): Promise<ByteSource | undefined> {
    const sources = await this.collectedMailboxes(archiveId);
    if (sources === undefined) return undefined;
    return sources.get(path)?.blob() ?? LOST_MAILBOX;
  }

  private collectedMailboxes(
    archiveId: string,
  ): Promise<Map<string, MailboxFile>> | undefined {
    const folder = this.folder;
    // A scan for another archive can sit beside the open index until that archive opens.
    if (folder === undefined || folder.archiveId !== archiveId) {
      return undefined;
    }
    if (this.mailboxes === undefined) {
      const collecting = collectFrom(folder)
        .then(({ mailboxes }) => mailboxMapOf(mailboxes))
        .catch((error: unknown) => {
          if (this.mailboxes === collecting) this.mailboxes = undefined;
          throw error;
        });
      this.mailboxes = collecting;
    }
    return this.mailboxes;
  }

  private async run(
    index: OpenIndex,
    folder: ScannedFolder,
    signal: AbortSignal,
    onProgress: (progress: IndexProgress) => void,
  ): Promise<IndexRunSummary> {
    try {
      const { mailboxes, walk } = await collectFrom(folder);
      folder.scanEntries = undefined;
      // A scan that landed during the walk replaced this folder, and its sources win.
      if (this.folder === folder) {
        this.mailboxes = Promise.resolve(mailboxMapOf(mailboxes));
      }
      return await indexArchive(
        mailboxes,
        { db: index.db, ...this.deps.indexer },
        { signal, onProgress, walk },
      );
    } finally {
      index.folderCounts.clear();
    }
  }

  /** With `archiveId`, refuses an index opened for another archive. */
  private requireIndex(archiveId?: string): OpenIndex {
    if (this.index === undefined) throw new Error('No index is open');
    if (archiveId !== undefined && archiveId !== this.index.archiveId) {
      throw new OtherArchiveOpenError();
    }
    return this.index;
  }
}
