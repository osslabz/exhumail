import type { BenchResult, QueryTiming } from './benchQueries.ts';

export const INDEX_TARGET_MB_PER_SECOND = 20;
export const QUERY_TARGET_P95_MS = 200;

const VARIANT_ORDER: readonly BenchResult['variant'][] = ['node', 'chromium'];

const row = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;
const separator = (count: number): string =>
  row(Array.from({ length: count }, () => '---'));

const oneDecimal = (value: number): string => value.toFixed(1);

function indexTarget(result: BenchResult): string {
  if (result.variant !== 'chromium') return 'n/a';
  return result.mbPerSecond >= INDEX_TARGET_MB_PER_SECOND
    ? 'met'
    : `missed (${oneDecimal(result.mbPerSecond)} vs ${INDEX_TARGET_MB_PER_SECOND} MB/s)`;
}

function queryTarget({ p95Ms }: QueryTiming): string {
  return p95Ms < QUERY_TARGET_P95_MS
    ? 'met'
    : `missed (${oneDecimal(p95Ms)} vs ${QUERY_TARGET_P95_MS} ms)`;
}

function indexingTable(results: readonly BenchResult[]): string[] {
  const header = [
    'Variant',
    'Storage',
    'Messages',
    'MB',
    'Seconds',
    'MB/s',
    'Messages/s',
    `Target (${INDEX_TARGET_MB_PER_SECOND} MB/s)`,
  ];
  return [
    row(header),
    separator(header.length),
    ...results.map((result) =>
      row([
        result.variant,
        result.storage,
        String(result.messages),
        oneDecimal(result.bytes / 1_000_000),
        oneDecimal(result.indexSeconds),
        oneDecimal(result.mbPerSecond),
        result.messagesPerSecond.toFixed(0),
        indexTarget(result),
      ]),
    ),
  ];
}

interface TimingColumns<T extends QueryTiming> {
  /** Headers of the cells every variant shares, label first. */
  shared: readonly string[];
  sharedCells: (timing: T) => string[];
  /** Headers of each variant's cells, without the variant prefix. */
  perVariant: readonly string[];
  variantCells: (timing: T) => string[];
}

/** One row per label, with each variant's cells side by side; a variant without the label leaves its cells empty. */
function timingTable<T extends QueryTiming>(
  variants: readonly { variant: string; timings: readonly T[] }[],
  columns: TimingColumns<T>,
): string[] {
  const header = [
    ...columns.shared,
    ...variants.flatMap(({ variant }) =>
      columns.perVariant.map((column) => `${variant} ${column}`),
    ),
  ];
  const firstByLabel = new Map<string, T>();
  for (const { timings } of variants) {
    for (const timing of timings) {
      if (!firstByLabel.has(timing.label)) {
        firstByLabel.set(timing.label, timing);
      }
    }
  }
  const rows = [...firstByLabel].map(([label, first]) => {
    const cells = variants.flatMap(({ timings }) => {
      const timing = timings.find((candidate) => candidate.label === label);
      return timing === undefined
        ? columns.perVariant.map(() => '')
        : columns.variantCells(timing);
    });
    return row([...columns.sharedCells(first), ...cells]);
  });
  return [row(header), separator(header.length), ...rows];
}

const latencyCells = (timing: QueryTiming): string[] => [
  oneDecimal(timing.p50Ms),
  oneDecimal(timing.p95Ms),
  queryTarget(timing),
];

function queryTable(results: readonly BenchResult[]): string[] {
  return timingTable(
    results.map(({ variant, queries }) => ({ variant, timings: queries })),
    {
      shared: ['Query', 'Text'],
      sharedCells: ({ label, query }) => [label, `\`${query}\``],
      perVariant: ['hits', 'p50 ms', 'p95 ms', 'target'],
      variantCells: (timing) => [String(timing.total), ...latencyCells(timing)],
    },
  );
}

function deepPageTable(results: readonly BenchResult[]): string[] {
  return timingTable(
    results.flatMap(({ variant, deepPages }) =>
      deepPages === undefined ? [] : [{ variant, timings: deepPages }],
    ),
    {
      shared: ['Deepest page', 'Text', 'Folder'],
      sharedCells: ({ label, query, folderPath }) => [
        label,
        `\`${query}\``,
        folderPath ?? '',
      ],
      perVariant: ['offset', 'p50 ms', 'p95 ms', 'target'],
      variantCells: (timing) => [
        String(timing.offset),
        ...latencyCells(timing),
      ],
    },
  );
}

export function renderBenchResults(results: readonly BenchResult[]): string {
  const ordered = [...results].sort(
    (a, b) =>
      VARIANT_ORDER.indexOf(a.variant) - VARIANT_ORDER.indexOf(b.variant),
  );
  return [
    ...indexingTable(ordered),
    '',
    ...queryTable(ordered),
    '',
    ...(ordered.some(({ deepPages }) => deepPages !== undefined)
      ? [...deepPageTable(ordered), '']
      : []),
    `Targets: indexing at least ${INDEX_TARGET_MB_PER_SECOND} MB/s (Chromium only), query p95 under ${QUERY_TARGET_P95_MS} ms.`,
    '',
    'Machines:',
    '',
    ...ordered.map(({ variant, machine }) => `- ${variant}: ${machine}`),
  ].join('\n');
}
