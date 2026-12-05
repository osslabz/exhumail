import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';
import {
  DEFAULT_MESSAGES,
  rewritesResultsTable,
  VARIANTS,
  type BenchOptions,
} from './bench/benchOptions.ts';
import type { BenchResult } from './bench/benchQueries.ts';
import { runChromiumBench } from './bench/chromiumBench.ts';
import type { ChromiumAttribution } from './bench/chromiumAttribution.ts';
import type { NodeAttribution } from './bench/nodeBench.ts';
import { renderBenchResults } from './bench/renderBench.ts';
import {
  GENERATOR_VERSION,
  MAILBOX_COUNT,
  syntheticMailboxes,
} from './bench/syntheticArchive.ts';
import {
  replaceBetweenMarkers,
  type Markers,
} from './markdown/replaceBetweenMarkers.ts';

const SEED = 1;
const SIZE_CHECK_MESSAGES = 20_000;
const NODE_DATABASE_LIMIT_BYTES = 1_000_000_000;
const RESULTS_DIR = 'test-results/bench';
const DOC_PATH = 'docs/benchmarks.md';
const BENCH_MARKERS: Markers = {
  start: '<!-- bench-results:start -->',
  end: '<!-- bench-results:end -->',
};
interface Mailbox {
  path: string;
  folderPath: string;
  messages: number;
}

function parseOptions(): BenchOptions & { skipAttribution: boolean } {
  const { values } = parseArgs({
    options: {
      messages: { type: 'string', default: String(DEFAULT_MESSAGES) },
      only: { type: 'string' },
      'skip-attribution': { type: 'boolean', default: false },
    },
  });
  const messages = Number(values.messages);
  if (!Number.isInteger(messages) || messages < MAILBOX_COUNT) {
    throw new RangeError(
      `--messages must be an integer of at least ${MAILBOX_COUNT}, got ${values.messages}`,
    );
  }
  const only = VARIANTS.find((variant) => variant === values.only);
  if (values.only !== undefined && only === undefined) {
    throw new RangeError(`--only must be node or chromium, got ${values.only}`);
  }
  return { messages, only, skipAttribution: values['skip-attribution'] };
}

/** Writes the archive once; a directory with `.complete` is reused. */
function ensureArchive(messages: number): {
  dir: string;
  mailboxes: Mailbox[];
} {
  const dir = join(
    tmpdir(),
    'exhumail-bench',
    `v${GENERATOR_VERSION}-${messages}-${SEED}`,
  );
  const marker = join(dir, '.complete');
  if (existsSync(marker)) {
    return {
      dir,
      mailboxes: JSON.parse(readFileSync(marker, 'utf8')) as Mailbox[],
    };
  }
  rmSync(dir, { recursive: true, force: true });
  const mailboxes: Mailbox[] = [];
  console.log(`Generating ${messages} messages in ${dir}`);
  for (const { bytes, ...mailbox } of syntheticMailboxes({
    messages,
    seed: SEED,
  })) {
    const file = join(dir, mailbox.path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    mailboxes.push(mailbox);
  }
  writeFileSync(marker, JSON.stringify(mailboxes));
  return { dir, mailboxes };
}

function writeJson(name: string, value: unknown): void {
  mkdirSync(RESULTS_DIR, { recursive: true });
  writeFileSync(join(RESULTS_DIR, name), `${JSON.stringify(value, null, 2)}\n`);
}

type RunNodeBench = typeof import('./bench/nodeBench.ts').runNodeBench;

interface NodeRun {
  result: BenchResult;
  attribution: NodeAttribution;
}

async function runNode(
  runNodeBench: RunNodeBench,
  messages: number,
): Promise<NodeRun> {
  const { dir, mailboxes } = ensureArchive(messages);
  let attribution: NodeAttribution | undefined;
  const result = await runNodeBench(dir, mailboxes, (measured) => {
    attribution = measured;
  });
  if (attribution === undefined) throw new Error('Node bench reported nothing');
  return { result, attribution };
}

/** The in-memory database must stay under about 1 GB, so a 20k run decides how many messages fit. */
async function runCappedNode(
  runNodeBench: RunNodeBench,
  requested: number,
): Promise<NodeRun> {
  if (requested <= SIZE_CHECK_MESSAGES) return runNode(runNodeBench, requested);
  const check = await runNode(runNodeBench, SIZE_CHECK_MESSAGES);
  const bytesPerMessage = check.attribution.databaseBytes / SIZE_CHECK_MESSAGES;
  console.log(
    `Size check: ${check.attribution.databaseBytes} database bytes for ${SIZE_CHECK_MESSAGES} messages`,
  );
  if (bytesPerMessage * requested <= NODE_DATABASE_LIMIT_BYTES) {
    return runNode(runNodeBench, requested);
  }
  const fitting =
    Math.floor(NODE_DATABASE_LIMIT_BYTES / bytesPerMessage / MAILBOX_COUNT) *
    MAILBOX_COUNT;
  console.log(
    `The database would exceed 1 GB at ${requested} messages; running ${Math.max(fitting, SIZE_CHECK_MESSAGES)} instead`,
  );
  return fitting <= SIZE_CHECK_MESSAGES
    ? check
    : runNode(runNodeBench, fitting);
}

async function runNodeVariant(messages: number): Promise<BenchResult> {
  const server = await createServer({
    server: { port: 0, host: '127.0.0.1', hmr: false },
    logLevel: 'error',
  });
  try {
    const { runNodeBench } = (await server.ssrLoadModule(
      '/scripts/bench/nodeBench.ts',
    )) as typeof import('./bench/nodeBench.ts');
    const { result, attribution } = await runCappedNode(runNodeBench, messages);
    console.log(
      `Node ran ${result.messages} of ${messages} requested messages`,
    );
    writeJson('node.json', result);
    writeJson('node-attribution.json', attribution);
    console.log(JSON.stringify(attribution, null, 2));
    return result;
  } finally {
    await server.close();
  }
}

async function runChromiumVariant(
  messages: number,
  skipAttribution: boolean,
): Promise<BenchResult> {
  const { dir } = ensureArchive(messages);
  const server = await createServer({
    server: { port: 0, host: '127.0.0.1', hmr: false },
    logLevel: 'error',
  });
  try {
    await server.listen();
    const baseUrl = server.resolvedUrls?.local[0];
    if (baseUrl === undefined) throw new Error('The Vite server has no URL');
    let attribution: ChromiumAttribution | undefined;
    const result = await runChromiumBench(
      baseUrl,
      dir,
      skipAttribution
        ? undefined
        : (measured) => {
            attribution = measured;
          },
    );
    writeJson('chromium.json', result);
    if (attribution !== undefined) {
      writeJson('chromium-attribution.json', attribution);
      console.log(JSON.stringify(attribution, null, 2));
    }
    return result;
  } finally {
    await server.close();
  }
}

const options = parseOptions();
const results: BenchResult[] = [];
if (options.only !== 'chromium') {
  results.push(await runNodeVariant(options.messages));
}
if (options.only !== 'node') {
  results.push(
    await runChromiumVariant(options.messages, options.skipAttribution),
  );
}

const table = renderBenchResults(results);
console.log(`\n${table}`);
if (rewritesResultsTable(options)) {
  writeFileSync(
    DOC_PATH,
    replaceBetweenMarkers(readFileSync(DOC_PATH, 'utf8'), table, BENCH_MARKERS),
  );
} else {
  console.log(
    `\n${DOC_PATH} left alone: only a run of ${VARIANTS.join(' and ')} at ${DEFAULT_MESSAGES} messages rewrites its results table.`,
  );
}
