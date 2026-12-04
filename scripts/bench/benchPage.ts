import * as Comlink from 'comlink';
import { pickedFolderFromFiles } from '../../src/ui/folderAccess/pickedFolder.ts';
import { PAGE_SIZE as LIST_PAGE_SIZE } from '../../src/ui/list/messageListModel.ts';
import { createWorkerClient } from '../../src/ui/workerClient.ts';
import type { PickedFolder } from '../../src/worker/api.ts';
import type { AttributionWorkerApi } from './attributionWorker.ts';
import {
  BENCH_QUERIES,
  DEEP_PAGE_QUERIES,
  deepestOffset,
  percentile,
  QUERY_REPEATS,
  WARMUP_REPEATS,
  type BenchResult,
  type DeepPageTiming,
  type QueryTiming,
} from './benchQueries.ts';
import type { ChromiumAttribution } from './chromiumAttribution.ts';

const ARCHIVE_ID = 'bench';
const PAGE_SIZE = 50;

export type PageBenchResult = Omit<BenchResult, 'machine'>;

export interface ExhumailBench {
  /** The product worker indexes the picked folder on OPFS, then answers the bench queries. */
  run(): Promise<PageBenchResult>;
  /** A bench worker indexes the picked folder on OPFS with each stage timed. */
  runAttribution(): Promise<ChromiumAttribution>;
}

declare global {
  interface Window {
    exhumailBench: ExhumailBench;
  }
}

function pickedFolder(): PickedFolder {
  const input = document.querySelector<HTMLInputElement>('#bench-input');
  const folder = pickedFolderFromFiles(input?.files ?? []);
  if (folder === undefined) throw new Error('No folder was picked');
  return folder;
}

async function run(): Promise<PageBenchResult> {
  // A stopped worker rejects the calls below, which fails the run.
  const worker = createWorkerClient(() => undefined).api;
  const storage = await worker.initStorage();
  if (storage.mode !== 'opfs-sahpool') {
    throw new Error(`Storage is ${JSON.stringify(storage)}, not opfs-sahpool`);
  }
  const scan = await worker.scanFolder(
    { kind: 'files', ...pickedFolder() },
    ARCHIVE_ID,
  );
  const opened = await worker.openIndex(ARCHIVE_ID);
  if (opened.kind !== 'opened') {
    throw new Error(`Index did not open: ${JSON.stringify(opened)}`);
  }

  const start = performance.now();
  const outcome = await worker.startIndex(
    { indexInMemoryConfirmed: false },
    Comlink.proxy(() => undefined),
  );
  const indexSeconds = (performance.now() - start) / 1000;
  if (outcome.kind !== 'finished' || outcome.summary.status !== 'completed') {
    throw new Error(`Indexing did not finish: ${JSON.stringify(outcome)}`);
  }
  const { messagesRead } = outcome.summary;
  const bytes = scan.counts.mailboxBytes;

  const queries: QueryTiming[] = [];
  for (const { label, query, sort } of BENCH_QUERIES) {
    const search = () =>
      worker.search(ARCHIVE_ID, {
        query,
        sort,
        offset: 0,
        limit: PAGE_SIZE,
        includeDeleted: false,
        withTotal: true,
        timeZone: 'UTC',
      });
    for (let repeat = 0; repeat < WARMUP_REPEATS; repeat += 1) await search();
    const samples: number[] = [];
    let total = 0;
    for (let repeat = 0; repeat < QUERY_REPEATS; repeat += 1) {
      const begin = performance.now();
      total = (await search()).total ?? 0;
      samples.push(performance.now() - begin);
    }
    queries.push({
      label,
      query,
      total,
      p50Ms: percentile(samples, 50),
      p95Ms: percentile(samples, 95),
    });
  }

  const deepPages: DeepPageTiming[] = [];
  for (const { label, query, sort, folderPath } of DEEP_PAGE_QUERIES) {
    const request = { query, sort, folderPath, includeDeleted: false };
    const { total = 0 } = await worker.search(ARCHIVE_ID, {
      ...request,
      offset: 0,
      limit: LIST_PAGE_SIZE,
      withTotal: true,
      timeZone: 'UTC',
    });
    const offset = deepestOffset(total, LIST_PAGE_SIZE);
    const search = () =>
      worker.search(ARCHIVE_ID, {
        ...request,
        offset,
        limit: LIST_PAGE_SIZE,
        withTotal: false,
        timeZone: 'UTC',
      });
    for (let repeat = 0; repeat < WARMUP_REPEATS; repeat += 1) await search();
    const samples: number[] = [];
    for (let repeat = 0; repeat < QUERY_REPEATS; repeat += 1) {
      const begin = performance.now();
      await search();
      samples.push(performance.now() - begin);
    }
    deepPages.push({
      label,
      query,
      folderPath,
      offset,
      total,
      p50Ms: percentile(samples, 50),
      p95Ms: percentile(samples, 95),
    });
  }

  return {
    variant: 'chromium',
    storage: storage.mode,
    messages: messagesRead,
    bytes,
    indexSeconds,
    mbPerSecond: bytes / 1_000_000 / indexSeconds,
    messagesPerSecond: messagesRead / indexSeconds,
    queries,
    deepPages,
  };
}

async function runAttribution(): Promise<ChromiumAttribution> {
  const worker = new Worker(
    new URL('./attributionWorker.ts', import.meta.url),
    { type: 'module' },
  );
  try {
    return await Comlink.wrap<AttributionWorkerApi>(worker).attribute(
      pickedFolder(),
    );
  } finally {
    worker.terminate();
  }
}

window.exhumailBench = { run, runAttribution };
