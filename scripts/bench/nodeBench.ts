import type { Database } from '@sqlite.org/sqlite-wasm';
import { openAsBlob, readFileSync, statSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import {
  indexArchive,
  type ParseFunction,
} from '../../src/core/index/indexer.ts';
import { IndexStore } from '../../src/core/index/indexStore.ts';
import { migrate } from '../../src/core/index/schema.ts';
import type { IndexSource } from '../../src/core/index/types.ts';
import { normalisedHashInput } from '../../src/core/parse/contentHash.ts';
import { messageContent } from '../../src/core/parse/messageContent.ts';
import { parseMessage } from '../../src/core/parse/parseMessage.ts';
import { compileQuery } from '../../src/core/query/compileQuery.ts';
import { parseQuery } from '../../src/core/query/parseQuery.ts';
import { searchMessages } from '../../src/core/query/searchMessages.ts';
import { mboxReader } from '../../src/core/readers/mbox/mboxReader.ts';
import { isMboxSeparatorBytes } from '../../src/core/readers/mbox/separator.ts';
import type { MailboxReader } from '../../src/core/readers/types.ts';
import { initSqliteModule } from '../../src/core/search/sqliteModule.ts';
import {
  BENCH_QUERIES,
  percentile,
  QUERY_REPEATS,
  WARMUP_REPEATS,
  type BenchQuery,
  type BenchResult,
  type QueryTiming,
} from './benchQueries.ts';

const PAGE_SIZE = 50;
const LINE_FEED = 0x0a;
const SEPARATOR_PASSES = 2;

/** Queries whose plans M3 reviews: the default list and the one that filters on a flag. */
const PLAN_QUERIES: readonly BenchQuery[] = [
  { label: 'default list', query: '', sort: 'newest' },
  { label: 'is:deleted', query: 'is:deleted', sort: 'newest' },
];

export interface ParseGroup {
  messages: number;
  megabytes: number;
  seconds: number;
}

export interface PlanReport extends QueryTiming {
  plan: string[];
}

export interface ClearReport {
  path: string;
  locations: number;
  seconds: number;
}

/** What the Node run measured beyond the headline numbers. */
export interface NodeAttribution {
  databaseBytes: number;
  indexing: {
    totalSeconds: number;
    readSeconds: number;
    parseSeconds: number;
    hashSeconds: number;
    writeSeconds: number;
    unattributedSeconds: number;
  };
  parse: { withAttachments: ParseGroup; withoutAttachments: ParseGroup };
  readerOnly: {
    seconds: number;
    mbPerSecond: number;
    normaliseSeconds: number;
  };
  separatorCheck: {
    lines: number;
    checkSeconds: number;
    inlinedSeconds: number;
  };
  clearSource: ClearReport[];
  plans: PlanReport[];
}

class Stopwatch {
  seconds = 0;

  async time<T>(work: () => Promise<T>): Promise<T> {
    const start = performance.now();
    try {
      return await work();
    } finally {
      this.add(performance.now() - start);
    }
  }

  add(milliseconds: number): void {
    this.seconds += milliseconds / 1000;
  }
}

async function* timedIteration<T>(
  iterable: AsyncIterable<T>,
  watch: Stopwatch,
): AsyncGenerator<T> {
  const iterator = iterable[Symbol.asyncIterator]();
  try {
    for (;;) {
      const next = await watch.time(() => iterator.next());
      if (next.done === true) return;
      yield next.value;
    }
  } finally {
    await iterator.return?.();
  }
}

function timedReader(reader: MailboxReader, watch: Stopwatch): MailboxReader {
  return {
    format: reader.format,
    read: (source, options) =>
      timedIteration(reader.read(source, options), watch),
  };
}

/** The indexer creates its own IndexStore, so the one wrapper goes on the prototype. Returns the undo. */
function timeWriteBatches(watch: Stopwatch): () => void {
  const original = Object.getOwnPropertyDescriptor(
    IndexStore.prototype,
    'writeBatch',
  )!.value as IndexStore['writeBatch'];
  IndexStore.prototype.writeBatch = function (...args) {
    const start = performance.now();
    try {
      return original.apply(this, args);
    } finally {
      watch.add(performance.now() - start);
    }
  };
  return () => {
    IndexStore.prototype.writeBatch = original;
  };
}

function emptyGroup(): ParseGroup {
  return { messages: 0, megabytes: 0, seconds: 0 };
}

function addToGroup(group: ParseGroup, bytes: number, seconds: number): void {
  group.messages += 1;
  group.megabytes += bytes / 1_000_000;
  group.seconds += seconds;
}

export function describeHost(): string {
  const [cpu] = cpus();
  const memoryGb = Math.round(totalmem() / 1024 ** 3);
  return `${cpu.model}, ${cpus().length} cores, ${memoryGb} GB, ${process.platform}, Node ${process.version}`;
}

function toIndexSources(
  archiveDir: string,
  mailboxes: readonly { path: string; folderPath: string }[],
): IndexSource[] {
  return mailboxes.map(({ path, folderPath }) => {
    const file = join(archiveDir, path);
    const { size, mtimeMs } = statSync(file);
    return {
      path,
      format: 'mbox',
      size,
      lastModified: mtimeMs,
      folderPath,
      blob: () => Promise.resolve(openAsBlob(file)),
    };
  });
}

function timeQuery(
  db: Database,
  { label, query, sort }: BenchQuery,
): QueryTiming {
  const run = () =>
    searchMessages(db, {
      query,
      sort,
      offset: 0,
      limit: PAGE_SIZE,
      includeDeleted: false,
      withTotal: true,
    });
  for (let repeat = 0; repeat < WARMUP_REPEATS; repeat += 1) run();
  const samples: number[] = [];
  let total = 0;
  for (let repeat = 0; repeat < QUERY_REPEATS; repeat += 1) {
    const start = performance.now();
    total = run().total ?? 0;
    samples.push(performance.now() - start);
  }
  return {
    label,
    query,
    total,
    p50Ms: percentile(samples, 50),
    p95Ms: percentile(samples, 95),
  };
}

function planOf(db: Database, { query, sort }: BenchQuery): string[] {
  const compiled = compileQuery(parseQuery(query).ast, {
    sort,
    includeDeleted: false,
    limit: PAGE_SIZE,
    offset: 0,
  });
  return db
    .selectArrays(`EXPLAIN QUERY PLAN ${compiled.sql}`, compiled.params)
    .map((row) => row[3] as string);
}

async function readerOnlyPass(
  sources: readonly IndexSource[],
  totalBytes: number,
): Promise<NodeAttribution['readerOnly']> {
  const reading = new Stopwatch();
  const normalising = new Stopwatch();
  const start = performance.now();
  for (const source of sources) {
    for await (const raw of timedIteration(
      mboxReader.read(await source.blob()),
      reading,
    )) {
      const begin = performance.now();
      normalisedHashInput(messageContent(raw.bytes, source.format));
      normalising.add(performance.now() - begin);
    }
  }
  const seconds = (performance.now() - start) / 1000;
  return {
    seconds,
    mbPerSecond: totalBytes / 1_000_000 / seconds,
    normaliseSeconds: normalising.seconds,
  };
}

function forEachLine(bytes: Uint8Array, visit: (line: Uint8Array) => void) {
  let start = 0;
  while (start < bytes.length) {
    const feed = bytes.indexOf(LINE_FEED, start);
    const end = feed === -1 ? bytes.length : feed + 1;
    visit(bytes.subarray(start, end));
    start = end;
  }
}

function startsWithFromSpaceInline(line: Uint8Array): boolean {
  return (
    line.length >= 5 &&
    line[0] === 0x46 &&
    line[1] === 0x72 &&
    line[2] === 0x6f &&
    line[3] === 0x6d &&
    line[4] === 0x20
  );
}

/** Times the separator check over every line of one mailbox, against an inlined prefix test over the same lines. */
function separatorCheckPass(
  archiveDir: string,
  source: IndexSource,
): NodeAttribution['separatorCheck'] {
  const bytes = readFileSync(join(archiveDir, source.path));
  const best = (visit: (line: Uint8Array) => void) => {
    let fastest = Infinity;
    for (let pass = 0; pass < SEPARATOR_PASSES; pass += 1) {
      const start = performance.now();
      forEachLine(bytes, visit);
      fastest = Math.min(fastest, (performance.now() - start) / 1000);
    }
    return fastest;
  };
  let lines = 0;
  let sink = 0;
  const checkSeconds = best((line) => {
    lines += 1;
    if (isMboxSeparatorBytes(line)) sink += 1;
  });
  const inlinedSeconds = best((line) => {
    if (startsWithFromSpaceInline(line)) sink += 1;
  });
  void sink;
  return {
    lines: lines / SEPARATOR_PASSES,
    checkSeconds,
    inlinedSeconds,
  };
}

/** Re-indexing a changed source clears it in one transaction; this times that transaction per source. */
function clearEverySource(
  db: Database,
  sources: readonly IndexSource[],
): ClearReport[] {
  const store = new IndexStore(db);
  try {
    const stored = new Map(store.listSources().map((row) => [row.path, row]));
    return sources.map((source) => {
      const existing = stored.get(source.path)!;
      const locations = db.selectValue(
        'SELECT COUNT(*) FROM message_location WHERE source_id = ?',
        [existing.id],
      ) as number;
      const start = performance.now();
      store.prepareSource(source, existing);
      return {
        path: source.path,
        locations,
        seconds: (performance.now() - start) / 1000,
      };
    });
  } finally {
    store.close();
  }
}

function databaseBytes(db: Database): number {
  return (
    (db.selectValue('PRAGMA page_count') as number) *
    (db.selectValue('PRAGMA page_size') as number)
  );
}

/**
 * Indexes the archive into an in-memory database and times the queries.
 * `onAttribution` receives the read/parse/hash split and the other measurements.
 */
export async function runNodeBench(
  archiveDir: string,
  mailboxes: readonly { path: string; folderPath: string }[],
  onAttribution?: (attribution: NodeAttribution) => void,
): Promise<BenchResult> {
  const sqlite3 = await initSqliteModule({
    print: () => undefined,
    printErr: () => undefined,
  });
  const db = new sqlite3.oo1.DB(':memory:');
  try {
    migrate(db);
    const sources = toIndexSources(archiveDir, mailboxes);
    const bytes = sources.reduce((sum, { size }) => sum + size, 0);

    const reading = new Stopwatch();
    const parsing = new Stopwatch();
    const hashing = new Stopwatch();
    const writing = new Stopwatch();
    const withAttachments = emptyGroup();
    const withoutAttachments = emptyGroup();
    const parse: ParseFunction = async (content) => {
      const start = performance.now();
      const parsed = await parseMessage(content);
      const seconds = (performance.now() - start) / 1000;
      parsing.seconds += seconds;
      addToGroup(
        parsed.attachments.length > 0 ? withAttachments : withoutAttachments,
        content.length,
        seconds,
      );
      return parsed;
    };

    const start = performance.now();
    const restoreWriteBatch = timeWriteBatches(writing);
    let summary: Awaited<ReturnType<typeof indexArchive>>;
    try {
      summary = await indexArchive(sources, {
        db,
        readers: { mbox: timedReader(mboxReader, reading) },
        parse,
        hash: (data) =>
          hashing.time(() => crypto.subtle.digest('SHA-256', data)),
      });
    } finally {
      restoreWriteBatch();
    }
    const indexSeconds = (performance.now() - start) / 1000;
    const failed = summary.sources.filter(
      ({ outcome }) => outcome !== 'indexed',
    );
    if (failed.length > 0) {
      throw new Error(
        `Indexing failed for ${failed.map(({ path }) => path).join(', ')}`,
      );
    }

    const queries = BENCH_QUERIES.map((query) => timeQuery(db, query));
    const plans = PLAN_QUERIES.map((query) => ({
      ...timeQuery(db, query),
      plan: planOf(db, query),
    }));
    if (onAttribution !== undefined) {
      const attribution: NodeAttribution = {
        databaseBytes: databaseBytes(db),
        indexing: {
          totalSeconds: indexSeconds,
          readSeconds: reading.seconds,
          parseSeconds: parsing.seconds,
          hashSeconds: hashing.seconds,
          writeSeconds: writing.seconds,
          unattributedSeconds:
            indexSeconds -
            reading.seconds -
            parsing.seconds -
            hashing.seconds -
            writing.seconds,
        },
        parse: { withAttachments, withoutAttachments },
        readerOnly: await readerOnlyPass(sources, bytes),
        separatorCheck: separatorCheckPass(archiveDir, sources[0]),
        clearSource: [],
        plans,
      };
      attribution.clearSource = clearEverySource(db, sources);
      onAttribution(attribution);
    }

    return {
      variant: 'node',
      storage: 'memory',
      machine: describeHost(),
      messages: summary.messagesRead,
      bytes,
      indexSeconds,
      mbPerSecond: bytes / 1_000_000 / indexSeconds,
      messagesPerSecond: summary.messagesRead / indexSeconds,
      queries,
    };
  } finally {
    db.close();
  }
}
