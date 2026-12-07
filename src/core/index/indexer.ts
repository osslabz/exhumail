import type { Database } from '@sqlite.org/sqlite-wasm';
import type { MailboxFormat } from '../archive/model';
import type { TreeWalk } from '../archive/scanCoverage';
import {
  ExhumailError,
  MessageParseError,
  describeErrorForLog,
} from '../errors';
import { contentHash, type HashFunction } from '../parse/contentHash';
import { plausibleDate } from '../parse/mailDate';
import type { ParsedMessage } from '../parse/parseMessage';
import { byPath } from '../pathOrder';
import type {
  MailboxFormatDescriptor,
  MailboxReader,
  RawMessage,
  ReadOptions,
} from '../readers/types';
import type { ByteSource } from '../source/sourceTree';
import {
  IndexStore,
  type BatchEntry,
  type IssueEntry,
  type ParseOutcome,
  type StoredMailbox,
} from './indexStore';
import type {
  ArchiveProgress,
  IndexProgress,
  IndexRunSummary,
  MailboxFile,
  MailboxOutcome,
  MailboxReport,
} from './types';

const DEFAULT_BATCH_SIZE = 500;
const BATCH_BYTE_LIMIT = 16 * 1024 * 1024;

export type ParseFunction = (bytes: Uint8Array) => Promise<ParsedMessage>;

export interface IndexerDeps {
  db: Database;
  formats: Readonly<Record<MailboxFormat, MailboxFormatDescriptor>>;
  parse: ParseFunction;
  hash: HashFunction;
}

export interface IndexRunOptions {
  signal?: AbortSignal;
  onProgress?: (progress: IndexProgress) => void;
  batchSize?: number;
  chunkSize?: number;
  /** Without it, every stored mailbox that is not among the mailboxes counts as removed. */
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

function emptyReport(path: string, outcome: MailboxOutcome): MailboxReport {
  return {
    path,
    outcome,
    messages: 0,
    duplicates: 0,
    parseErrors: 0,
    anomalies: 0,
  };
}

/** A stored mailbox the walk could not rule out: it is tried again and fails, so its data stays. */
function unverifiedMailboxFile(
  row: StoredMailbox,
  walk: TreeWalk,
): MailboxFile {
  const reason = walk.isUnreadable(row.path)
    ? 'File could not be read'
    : 'Folder could not be listed';
  return {
    path: row.path,
    format: row.format,
    folderPath: row.folderPath,
    // Never equals a stored size, so the mailbox is never taken as unchanged.
    size: -1,
    lastModified: row.mtime,
    blob: () => Promise.reject(new Error(reason)),
  };
}

/** The mailboxes to index and the stored paths to remove, as decided by the tree walk. */
function reconcileStored(
  mailboxes: readonly MailboxFile[],
  stored: readonly StoredMailbox[],
  walk?: TreeWalk,
): { mailboxes: MailboxFile[]; removed: StoredMailbox[] } {
  const present = new Set(mailboxes.map(({ path }) => path));
  const all = [...mailboxes];
  const removed: StoredMailbox[] = [];
  for (const row of stored) {
    if (present.has(row.path)) continue;
    if (walk && (walk.isUnreadable(row.path) || walk.isUnlisted(row.path))) {
      all.push(unverifiedMailboxFile(row, walk));
    } else {
      removed.push(row);
    }
  }
  return { mailboxes: all, removed };
}

function isUnchanged(mailbox: MailboxFile, stored: StoredMailbox): boolean {
  return (
    stored.indexedComplete &&
    stored.size === mailbox.size &&
    stored.mtime === mailbox.lastModified
  );
}

type ReadCounts = Pick<ArchiveProgress, 'messages' | 'bytesRead'>;

const NOTHING_READ: ReadCounts = { messages: 0, bytesRead: 0 };

/** What the index holds of a mailbox: all of an unchanged one, what a canceled run stored of an unfinished one. */
function heldCounts(
  mailbox: MailboxFile,
  stored: StoredMailbox | undefined,
): ReadCounts {
  if (stored === undefined) return NOTHING_READ;
  const size = Math.max(mailbox.size, 0);
  if (isUnchanged(mailbox, stored)) {
    return { messages: stored.locations, bytesRead: size };
  }
  if (stored.indexedComplete) return NOTHING_READ;
  return {
    messages: stored.locations,
    bytesRead: Math.min(stored.coveredBytes, size),
  };
}

function archiveAtStart(
  mailboxes: readonly MailboxFile[],
  stored: ReadonlyMap<string, StoredMailbox>,
  unchangedCount: number,
): ArchiveProgress {
  const archive: ArchiveProgress = {
    messages: 0,
    bytesRead: 0,
    bytesTotal: 0,
    mailboxesDone: unchangedCount,
    mailboxesTotal: mailboxes.length,
  };
  for (const mailbox of mailboxes) {
    const held = heldCounts(mailbox, stored.get(mailbox.path));
    archive.messages += held.messages;
    archive.bytesRead += held.bytesRead;
    archive.bytesTotal += Math.max(mailbox.size, 0);
  }
  return archive;
}

class ProgressTracker {
  private finishedBytes = 0;
  private mailboxesDone = 0;
  private messages = 0;
  private errors = 0;
  private current: NonNullable<IndexProgress['mailbox']> | null = null;
  private currentHeld = NOTHING_READ;
  private finishedGain: ReadCounts = { ...NOTHING_READ };

  constructor(
    private readonly bytesTotal: number,
    private readonly mailboxesTotal: number,
    private readonly archiveStart: ArchiveProgress,
    private readonly onProgress?: (progress: IndexProgress) => void,
  ) {}

  get bytesRead(): number {
    return this.finishedBytes + (this.current?.bytesRead ?? 0);
  }

  startMailbox(
    { path, folderPath }: Pick<MailboxFile, 'path' | 'folderPath'>,
    size: number,
    held: ReadCounts,
  ): void {
    this.currentHeld = held;
    this.current = {
      path,
      folderPath,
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

  finishMailbox(result: {
    bytesRead: number;
    errors: number;
    done: boolean;
  }): void {
    this.record(result.bytesRead, 0, result.errors);
    if (result.done) this.mailboxesDone += 1;
    this.emit();
    this.finishedBytes += result.bytesRead;
    const gain = this.currentGain();
    this.finishedGain.messages += gain.messages;
    this.finishedGain.bytesRead += gain.bytesRead;
    this.current = null;
  }

  // A mailbox read again counts no lower than what it held, so the counts never drop on Resume.
  private currentGain(): ReadCounts {
    if (this.current === null) return NOTHING_READ;
    return {
      messages: Math.max(this.current.messages - this.currentHeld.messages, 0),
      bytesRead: Math.max(
        this.current.bytesRead - this.currentHeld.bytesRead,
        0,
      ),
    };
  }

  private archiveProgress(): ArchiveProgress {
    const { messages, bytesRead, mailboxesDone } = this.archiveStart;
    const gain = this.currentGain();
    return {
      ...this.archiveStart,
      messages: messages + this.finishedGain.messages + gain.messages,
      bytesRead: bytesRead + this.finishedGain.bytesRead + gain.bytesRead,
      mailboxesDone: mailboxesDone + this.mailboxesDone,
    };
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
      mailbox: this.current && { ...this.current },
      total: {
        bytesRead: this.bytesRead,
        bytesTotal: this.bytesTotal,
        messages: this.messages,
        errors: this.errors,
        mailboxesDone: this.mailboxesDone,
        mailboxesTotal: this.mailboxesTotal,
      },
      archive: this.archiveProgress(),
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
    throw new ReadFailure(describeErrorForLog(error), { cause: error });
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
    return { parsed: null, parseError: describeErrorForLog(error) };
  }
}

class MailboxBatch {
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

class MailboxIndexing {
  readonly report: MailboxReport;
  private batch = new MailboxBatch();
  private consumedBytes = 0;
  private committedBytes = 0;
  private sourceId = 0;

  constructor(
    private readonly mailbox: MailboxFile,
    private readonly existing: StoredMailbox | undefined,
    private readonly context: RunContext,
  ) {
    this.report = emptyReport(mailbox.path, 'indexed');
  }

  async run(): Promise<MailboxReport> {
    const { deps, tracker } = this.context;
    // An unverified mailbox has size -1 and reads nothing.
    tracker.startMailbox(
      this.mailbox,
      Math.max(this.mailbox.size, 0),
      heldCounts(this.mailbox, this.existing),
    );
    await this.open(deps.formats[this.mailbox.format].reader);
    tracker.finishMailbox({
      bytesRead:
        this.report.outcome === 'indexed'
          ? this.mailbox.size
          : this.committedBytes,
      errors: this.report.outcome === 'failed' ? 1 : 0,
      done: this.report.outcome !== 'canceled',
    });
    return this.report;
  }

  // An existing mailbox keeps its data and stored state; a new one gets a row to hang the issue on.
  private keepSource(): number {
    return this.existing?.id ?? this.context.store.prepareSource(this.mailbox);
  }

  // The blob comes first: a mailbox that cannot be opened keeps its stored data.
  private async open(reader: MailboxReader): Promise<void> {
    let blob: ByteSource;
    try {
      blob = await this.mailbox.blob();
    } catch (error) {
      this.sourceId = this.keepSource();
      this.fail(describeErrorForLog(error));
      return;
    }
    this.sourceId = this.context.store.prepareSource(
      this.mailbox,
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
        this.fail(error.message);
      } else if (signal?.aborted && error === signal.reason) {
        this.report.outcome = 'canceled';
        this.flush();
      } else {
        throw error;
      }
    }
  }

  private async toEntry(raw: RawMessage): Promise<BatchEntry> {
    const { store, deps } = this.context;
    const content = deps.formats[this.mailbox.format].messageContent(raw.bytes);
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

  private fail(detail: string): void {
    this.report.outcome = 'failed';
    this.report.readError = detail;
    this.context.store.deleteIssues(this.sourceId, 'read-error');
    this.batch.issues.push({ kind: 'read-error', offset: null, detail });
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
    this.batch = new MailboxBatch();
  }
}

export async function indexArchive(
  mailboxes: readonly MailboxFile[],
  deps: IndexerDeps,
  options: IndexRunOptions = {},
): Promise<IndexRunSummary> {
  const store = new IndexStore(deps.db);
  const reports: MailboxReport[] = [];
  let status: IndexRunSummary['status'] = 'completed';
  let bytesRead: number;
  try {
    const stored = new Map(store.listSources().map((row) => [row.path, row]));
    const reconciled = reconcileStored(
      mailboxes,
      [...stored.values()],
      options.walk,
    );
    const ordered = [...reconciled.mailboxes].sort(byPath);
    const toRead = ordered.filter((mailbox) => {
      const row = stored.get(mailbox.path);
      const unchanged = row !== undefined && isUnchanged(mailbox, row);
      if (unchanged) {
        store.deleteIssues(row.id, 'read-error');
        reports.push(emptyReport(mailbox.path, 'unchanged'));
      }
      return !unchanged;
    });
    const tracker = new ProgressTracker(
      // An unverified mailbox has size -1 and reads nothing.
      toRead.reduce((sum, { size }) => sum + Math.max(size, 0), 0),
      toRead.length,
      archiveAtStart(ordered, stored, ordered.length - toRead.length),
      options.onProgress,
    );
    for (const mailbox of toRead) {
      if (options.signal?.aborted) {
        status = 'canceled';
        break;
      }
      const report = await new MailboxIndexing(
        mailbox,
        stored.get(mailbox.path),
        {
          store,
          deps,
          tracker,
          options,
        },
      ).run();
      reports.push(report);
      if (report.outcome === 'canceled') {
        status = 'canceled';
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
    mailboxes: reports,
    messagesRead: reports.reduce((sum, { messages }) => sum + messages, 0),
    messagesAdded: reports.reduce(
      (sum, { messages, duplicates }) => sum + messages - duplicates,
      0,
    ),
    bytesRead,
  };
}
