import type { Database } from '@sqlite.org/sqlite-wasm';
import type { MailboxFormat } from '../archive/model';
import { ExhumailError, MessageParseError, describeError } from '../errors';
import { contentHash, type HashFunction } from '../parse/contentHash';
import { messageContent } from '../parse/messageContent';
import type { ParsedMessage } from '../parse/parseMessage';
import type { MailboxReader, RawMessage, ReadOptions } from '../readers/types';
import { IndexStore, type BatchEntry, type IssueEntry } from './indexStore';
import type {
  IndexProgress,
  IndexRunSummary,
  IndexSource,
  SourceReport,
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
      source: this.current,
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
  source: IndexSource,
  options: ReadOptions,
): AsyncGenerator<RawMessage> {
  try {
    yield* reader.read(await source.blob(), options);
  } catch (error) {
    if (options.signal?.aborted && error === options.signal.reason) throw error;
    throw new ReadFailure(describeError(error), { cause: error });
  }
}

async function parseOrNull(
  parse: ParseFunction,
  content: Uint8Array,
  offset: number,
  issues: IssueEntry[],
): Promise<ParsedMessage | null> {
  try {
    return await parse(content);
  } catch (error) {
    if (!(error instanceof MessageParseError)) throw error;
    issues.push({
      kind: 'parse-error',
      offset,
      detail: describeError(error),
    });
    return null;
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
    private readonly context: RunContext,
  ) {
    this.report = {
      path: source.path,
      outcome: 'indexed',
      messages: 0,
      duplicates: 0,
      parseErrors: 0,
      anomalies: 0,
    };
  }

  async run(): Promise<SourceReport> {
    const { store, deps, tracker } = this.context;
    tracker.startSource(this.source.path, this.source.size);
    this.sourceId = store.prepareSource(this.source);
    const reader = deps.readers[this.source.format];
    if (reader === undefined) {
      this.fail('no-reader', `No reader for ${this.source.format}`);
    } else {
      await this.read(reader);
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

  private async read(reader: MailboxReader): Promise<void> {
    const { store, options } = this.context;
    const { signal, batchSize = DEFAULT_BATCH_SIZE, chunkSize } = options;
    try {
      for await (const raw of readMessages(reader, this.source, {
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
      store.markComplete(this.sourceId);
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
    entry.parsed = await parseOrNull(
      deps.parse,
      content,
      raw.offset,
      this.batch.issues,
    );
    entry.date = plausibleDate(entry.parsed?.date) ?? entry.date;
    return entry;
  }

  private fail(kind: 'no-reader' | 'read-error', detail: string): void {
    this.report.outcome = 'failed';
    this.report.readError = detail;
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
  const ordered = [...sources].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
  const tracker = new ProgressTracker(
    ordered.reduce((sum, { size }) => sum + size, 0),
    ordered.length,
    options.onProgress,
  );
  const store = new IndexStore(deps.db);
  const reports: SourceReport[] = [];
  let status: IndexRunSummary['status'] = 'completed';
  try {
    for (const source of ordered) {
      if (options.signal?.aborted) {
        status = 'cancelled';
        break;
      }
      const report = await new SourceIndexing(source, {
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
    bytesRead: tracker.bytesRead,
  };
}
