import type { Database } from '@sqlite.org/sqlite-wasm';
import type { MailboxFormat } from '../archive/model';
import { ExhumailError, MessageParseError, describeError } from '../errors';
import { contentHash, type HashFunction } from '../parse/contentHash';
import { messageContent } from '../parse/messageContent';
import type { ParsedMessage } from '../parse/parseMessage';
import type { MailboxReader, RawMessage, ReadOptions } from '../readers/types';
import type { ByteSource } from '../source/sourceTree';
import {
  IndexStore,
  type BatchEntry,
  type IssueEntry,
  type ParseOutcome,
  type StoredSource,
} from './indexStore';
import type {
  IndexProgress,
  IndexRunSummary,
  IndexSource,
  SourceOutcome,
  SourceReport,
  TreeWalk,
} from './types';

export const DEFAULT_BATCH_SIZE = 500;
export const BATCH_BYTE_LIMIT = 16 * 1024 * 1024;

const FIRST_PLAUSIBLE_SECONDS = Date.UTC(1970, 0, 1) / 1000;
const FIRST_IMPLAUSIBLE_SECONDS = Date.UTC(2100, 0, 1) / 1000;

export type ParseFunction = (bytes: Uint8Array) => Promise<ParsedMessage>;

export interface IndexerDeps {
  db: Database;
  readers: Partial<Record<MailboxFormat, MailboxReader>>;
  parse: ParseFunction;
  hash: HashFunction;
}

export interface IndexRunOptions {
  signal?: AbortSignal;
  onProgress?: (progress: IndexProgress) => void;
  batchSize?: number;
  chunkSize?: number;
  /** Without it, every stored source that is not among the sources counts as removed. */
  walk?: TreeWalk;
}

interface RunContext {
  store: IndexStore;
  deps: IndexerDeps;
  tracker: ProgressTracker;
  options: IndexRunOptions;
}

/** Marks an error from the reader or the byte source, as opposed to one of ours. */
class ReadFailure extends ExhumailError {}

/** Mail dates outside 1970 to 2099 are mis-parses or forgeries and would wreck date sorting. */
export function plausibleDate(seconds: number | undefined): number | undefined {
  return seconds !== undefined &&
    seconds >= FIRST_PLAUSIBLE_SECONDS &&
    seconds < FIRST_IMPLAUSIBLE_SECONDS
    ? seconds
    : undefined;
}

function emptyReport(path: string, outcome: SourceOutcome): SourceReport {
  return {
    path,
    outcome,
    messages: 0,
    duplicates: 0,
    parseErrors: 0,
    anomalies: 0,
  };
}

/** A stored source the walk could not rule out: it is tried again and fails, so its data stays. */
function unverifiedSource(row: StoredSource, walk: TreeWalk): IndexSource {
  const reason = walk.isUnreadable(row.path)
    ? 'File could not be read'
    : 'Folder could not be listed';
  return {
    path: row.path,
    format: row.format,
    folderPath: row.folderPath,
    // Never equals a stored size, so the source is never taken as unchanged.
    size: -1,
    lastModified: row.mtime,
    blob: () => Promise.reject(new Error(reason)),
  };
}

/** The sources to index and the stored paths to remove, as decided by the tree walk. */
function reconcileStored(
  sources: readonly IndexSource[],
  stored: readonly StoredSource[],
  walk?: TreeWalk,
): { sources: IndexSource[]; removed: StoredSource[] } {
  const present = new Set(sources.map(({ path }) => path));
  const all = [...sources];
  const removed: StoredSource[] = [];
  for (const row of stored) {
    if (present.has(row.path)) continue;
    if (walk && (walk.isUnreadable(row.path) || walk.isUnlisted(row.path))) {
      all.push(unverifiedSource(row, walk));
    } else {
      removed.push(row);
    }
  }
  return { sources: all, removed };
}

function isUnchanged(source: IndexSource, stored: StoredSource): boolean {
  return (
    stored.indexedComplete &&
    stored.size === source.size &&
    stored.mtime === source.lastModified
  );
}

class ProgressTracker {
  private finishedBytes = 0;
  private sourcesDone = 0;
  private messages = 0;
  private errors = 0;
  private current: NonNullable<IndexProgress['source']> | null = null;

  constructor(
    private readonly bytesTotal: number,
    private readonly sourcesTotal: number,
    private readonly onProgress?: (progress: IndexProgress) => void,
  ) {}

  get bytesRead(): number {
    return this.finishedBytes + (this.current?.bytesRead ?? 0);
  }

  startSource(path: string, size: number): void {
    this.current = {
      path,
      bytesRead: 0,
      bytesTotal: size,
      messages: 0,
      errors: 0,
    };
    this.emit();
  }

  committed(bytesRead: number, messages: number, errors: number): void {
    this.record(bytesRead, messages, errors);
    this.emit();
  }

  finishSource(bytesRead: number, errors: number, done: boolean): void {
    this.record(bytesRead, 0, errors);
    if (done) this.sourcesDone += 1;
    this.emit();
    this.finishedBytes += bytesRead;
    this.current = null;
  }

  private record(bytesRead: number, messages: number, errors: number): void {
    if (this.current === null) return;
    this.current.bytesRead = bytesRead;
    this.current.messages += messages;
    this.current.errors += errors;
    this.messages += messages;
    this.errors += errors;
  }

  private emit(): void {
    this.onProgress?.({
      source: this.current && { ...this.current },
      total: {
        bytesRead: this.bytesRead,
        bytesTotal: this.bytesTotal,
        messages: this.messages,
        errors: this.errors,
        sourcesDone: this.sourcesDone,
        sourcesTotal: this.sourcesTotal,
      },
    });
  }
}

async function* readMessages(
  reader: MailboxReader,
  blob: ByteSource,
  options: ReadOptions,
): AsyncGenerator<RawMessage> {
  try {
    yield* reader.read(blob, options);
  } catch (error) {
    if (options.signal?.aborted && error === options.signal.reason) throw error;
    throw new ReadFailure(describeError(error), { cause: error });
  }
}

async function tryParse(
  parse: ParseFunction,
  content: Uint8Array,
): Promise<ParseOutcome> {
  try {
    return { parsed: await parse(content) };
  } catch (error) {
    if (!(error instanceof MessageParseError)) throw error;
    return { parsed: null, parseError: describeError(error) };
  }
}

class SourceBatch {
  entries: BatchEntry[] = [];
  issues: IssueEntry[] = [];
  bytes = 0;
  readonly hashes = new Set<string>();

  isEmpty(): boolean {
    return this.entries.length === 0 && this.issues.length === 0;
  }

  isFull(batchSize: number): boolean {
    return this.entries.length >= batchSize || this.bytes >= BATCH_BYTE_LIMIT;
  }
}

class SourceIndexing {
  readonly report: SourceReport;
  private batch = new SourceBatch();
  private consumedBytes = 0;
  private committedBytes = 0;
  private sourceId = 0;

  constructor(
    private readonly source: IndexSource,
    private readonly existing: StoredSource | undefined,
    private readonly context: RunContext,
  ) {
    this.report = emptyReport(source.path, 'indexed');
  }

  async run(): Promise<SourceReport> {
    const { deps, tracker } = this.context;
    // An unverified source has size -1 and reads nothing.
    tracker.startSource(this.source.path, Math.max(this.source.size, 0));
    const reader = deps.readers[this.source.format];
    if (reader === undefined) {
      this.sourceId = this.keepSource();
      this.fail('no-reader', `No reader for ${this.source.format}`);
    } else {
      await this.open(reader);
    }
    tracker.finishSource(
      this.report.outcome === 'indexed'
        ? this.source.size
        : this.committedBytes,
      this.report.outcome === 'failed' ? 1 : 0,
      this.report.outcome !== 'cancelled',
    );
    return this.report;
  }

  // An existing source keeps its data and stored state; a new one gets a row to hang the issue on.
  private keepSource(): number {
    return this.existing?.id ?? this.context.store.prepareSource(this.source);
  }

  // The blob comes first: a source that cannot be opened keeps its stored data.
  private async open(reader: MailboxReader): Promise<void> {
    let blob: ByteSource;
    try {
      blob = await this.source.blob();
    } catch (error) {
      this.sourceId = this.keepSource();
      this.fail('read-error', describeError(error));
      return;
    }
    this.sourceId = this.context.store.prepareSource(
      this.source,
      this.existing,
    );
    await this.read(reader, blob);
  }

  private async read(reader: MailboxReader, blob: ByteSource): Promise<void> {
    const { store, options } = this.context;
    const { signal, batchSize = DEFAULT_BATCH_SIZE, chunkSize } = options;
    try {
      for await (const raw of readMessages(reader, blob, {
        chunkSize,
        signal,
        onAnomaly: ({ offset, kind }) =>
          this.batch.issues.push({
            kind: `anomaly:${kind}`,
            offset,
            detail: '',
          }),
      })) {
        signal?.throwIfAborted();
        this.batch.entries.push(await this.toEntry(raw));
        this.batch.bytes += raw.length;
        this.consumedBytes = raw.offset + raw.length;
        if (this.batch.isFull(batchSize)) this.flush();
      }
      this.flush();
      store.completeSource(this.sourceId);
    } catch (error) {
      if (error instanceof ReadFailure) {
        this.fail('read-error', error.message);
      } else if (signal?.aborted && error === signal.reason) {
        this.report.outcome = 'cancelled';
        this.flush();
      } else {
        throw error;
      }
    }
  }

  private async toEntry(raw: RawMessage): Promise<BatchEntry> {
    const { store, deps } = this.context;
    const content = messageContent(raw.bytes, this.source.format);
    const hash = await contentHash(content, deps.hash);
    const entry: BatchEntry = {
      offset: raw.offset,
      length: raw.length,
      flags: raw.flags,
      hash,
      date: plausibleDate(raw.receivedAt) ?? null,
    };
    if (this.batch.hashes.has(hash) || store.hasMessage(hash)) return entry;
    this.batch.hashes.add(hash);
    const outcome = await tryParse(deps.parse, content);
    const date = plausibleDate(outcome.parsed?.date) ?? entry.date;
    return outcome.parsed === null
      ? { ...entry, date, parsed: null, parseError: outcome.parseError }
      : { ...entry, date, parsed: outcome.parsed };
  }

  private fail(kind: 'no-reader' | 'read-error', detail: string): void {
    this.report.outcome = 'failed';
    this.report.readError = detail;
    this.context.store.deleteIssues(this.sourceId, kind);
    this.batch.issues.push({ kind, offset: null, detail });
    this.flush();
  }

  private flush(): void {
    const { store, tracker } = this.context;
    const { entries, issues } = this.batch;
    if (this.batch.isEmpty()) return;
    store.writeBatch(this.sourceId, entries, issues);
    const duplicates = entries.filter(({ parsed }) => parsed === undefined);
    const parseFailures = entries.filter(({ parsed }) => parsed === null);
    this.report.messages += entries.length;
    this.report.duplicates += duplicates.length;
    this.report.parseErrors += parseFailures.length;
    const anomalies = issues.filter(({ kind }) =>
      kind.startsWith('anomaly:'),
    ).length;
    this.report.anomalies += anomalies;
    this.committedBytes = this.consumedBytes;
    tracker.committed(
      this.committedBytes,
      entries.length,
      parseFailures.length + anomalies,
    );
    this.batch = new SourceBatch();
  }
}

export async function indexArchive(
  sources: readonly IndexSource[],
  deps: IndexerDeps,
  options: IndexRunOptions = {},
): Promise<IndexRunSummary> {
  const store = new IndexStore(deps.db);
  const reports: SourceReport[] = [];
  let status: IndexRunSummary['status'] = 'completed';
  let bytesRead: number;
  try {
    const stored = new Map(store.listSources().map((row) => [row.path, row]));
    const reconciled = reconcileStored(
      sources,
      [...stored.values()],
      options.walk,
    );
    const ordered = [...reconciled.sources].sort((a, b) =>
      a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
    );
    const toRead = ordered.filter((source) => {
      const row = stored.get(source.path);
      const unchanged = row !== undefined && isUnchanged(source, row);
      if (unchanged) {
        store.deleteIssues(row.id, 'read-error');
        reports.push(emptyReport(source.path, 'unchanged'));
      }
      return !unchanged;
    });
    const tracker = new ProgressTracker(
      // An unverified source has size -1 and reads nothing.
      toRead.reduce((sum, { size }) => sum + Math.max(size, 0), 0),
      toRead.length,
      options.onProgress,
    );
    for (const source of toRead) {
      if (options.signal?.aborted) {
        status = 'cancelled';
        break;
      }
      const report = await new SourceIndexing(source, stored.get(source.path), {
        store,
        deps,
        tracker,
        options,
      }).run();
      reports.push(report);
      if (report.outcome === 'cancelled') {
        status = 'cancelled';
        break;
      }
    }
    bytesRead = tracker.bytesRead;
    // After the read, so a renamed mailbox finds its messages stored and costs no parse.
    for (const row of reconciled.removed) {
      store.removeSource(row.id);
      reports.push(emptyReport(row.path, 'removed'));
    }
  } finally {
    store.close();
  }
  return {
    status,
    sources: reports,
    messagesRead: reports.reduce((sum, { messages }) => sum + messages, 0),
    messagesAdded: reports.reduce(
      (sum, { messages, duplicates }) => sum + messages - duplicates,
      0,
    ),
    bytesRead,
  };
}
