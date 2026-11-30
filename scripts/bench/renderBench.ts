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

function queryTable(results: readonly BenchResult[]): string[] {
  const header = [
    'Query',
    'Text',
    ...results.flatMap(({ variant }) => [
      `${variant} hits`,
      `${variant} p50 ms`,
      `${variant} p95 ms`,
      `${variant} target`,
    ]),
  ];
  const labels = new Map<string, string>();
  for (const { queries } of results) {
    for (const { label, query } of queries) labels.set(label, query);
  }
  const rows = [...labels].map(([label, query]) => {
    const cells = results.flatMap(({ queries }) => {
      const timing = queries.find((candidate) => candidate.label === label);
      return timing === undefined
        ? ['', '', '', '']
        : [
            String(timing.total),
            oneDecimal(timing.p50Ms),
            oneDecimal(timing.p95Ms),
            queryTarget(timing),
          ];
    });
    return row([label, `\`${query}\``, ...cells]);
  });
  return [row(header), separator(header.length), ...rows];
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
    `Targets: indexing at least ${INDEX_TARGET_MB_PER_SECOND} MB/s (Chromium only), query p95 under ${QUERY_TARGET_P95_MS} ms.`,
    '',
    'Machines:',
    '',
    ...ordered.map(({ variant, machine }) => `- ${variant}: ${machine}`),
  ].join('\n');
}
