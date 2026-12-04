import { describe, expect, it } from 'vitest';
import type { BenchResult } from '../../../../scripts/bench/benchQueries';
import { renderBenchResults } from '../../../../scripts/bench/renderBench';

function result(overrides: Partial<BenchResult>): BenchResult {
  return {
    variant: 'node',
    storage: 'memory',
    machine: 'Test CPU, 8 cores, 16 GB, linux, Node v24',
    messages: 100_000,
    bytes: 2_000_000_000,
    indexSeconds: 100,
    mbPerSecond: 20,
    messagesPerSecond: 1000,
    queries: [
      { label: 'word', query: 'rechnung', total: 12, p50Ms: 3.14, p95Ms: 120 },
      { label: 'phrase', query: '"a b"', total: 0, p50Ms: 50, p95Ms: 230.44 },
    ],
    ...overrides,
  };
}

const NODE = result({});
const CHROMIUM = result({
  variant: 'chromium',
  storage: 'opfs-sahpool',
  machine: 'Test CPU, Chromium 150',
  indexSeconds: 108.7,
  mbPerSecond: 18.4,
  messagesPerSecond: 920,
  queries: [
    { label: 'word', query: 'rechnung', total: 12, p50Ms: 4, p95Ms: 190.5 },
    { label: 'phrase', query: '"a b"', total: 0, p50Ms: 5, p95Ms: 9 },
  ],
});

describe('renderBenchResults', () => {
  it('renders both tables with target verdicts', () => {
    expect(renderBenchResults([CHROMIUM, NODE])).toBe(
      [
        '| Variant | Storage | Messages | MB | Seconds | MB/s | Messages/s | Target (20 MB/s) |',
        '| --- | --- | --- | --- | --- | --- | --- | --- |',
        '| node | memory | 100000 | 2000.0 | 100.0 | 20.0 | 1000 | n/a |',
        '| chromium | opfs-sahpool | 100000 | 2000.0 | 108.7 | 18.4 | 920 | missed (18.4 vs 20 MB/s) |',
        '',
        '| Query | Text | node hits | node p50 ms | node p95 ms | node target | chromium hits | chromium p50 ms | chromium p95 ms | chromium target |',
        '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
        '| word | `rechnung` | 12 | 3.1 | 120.0 | met | 12 | 4.0 | 190.5 | met |',
        '| phrase | `"a b"` | 0 | 50.0 | 230.4 | missed (230.4 vs 200 ms) | 0 | 5.0 | 9.0 | met |',
        '',
        'Targets: indexing at least 20 MB/s (Chromium only), query p95 under 200 ms.',
        '',
        'Machines:',
        '',
        '- node: Test CPU, 8 cores, 16 GB, linux, Node v24',
        '- chromium: Test CPU, Chromium 150',
      ].join('\n'),
    );
  });

  it('meets the indexing target at exactly 20 MB/s on Chromium', () => {
    const text = renderBenchResults([
      result({ variant: 'chromium', mbPerSecond: 20 }),
    ]);
    expect(text).toContain('| 20.0 | 1000 | met |');
  });

  it('renders a single variant', () => {
    const text = renderBenchResults([NODE]);
    expect(text).toContain('node hits');
    expect(text).not.toContain('chromium');
  });

  it('renders the deepest pages of the variants that measured them', () => {
    const chromium: BenchResult = {
      ...CHROMIUM,
      deepPages: [
        {
          label: 'deepest page: folder',
          query: '',
          folderPath: 'Mail/Local Folders/Inbox/Box-07',
          offset: 49_900,
          total: 50_000,
          p50Ms: 12.34,
          p95Ms: 250,
        },
      ],
    };
    const lines = renderBenchResults([NODE, chromium]).split('\n');
    expect(lines).toContain(
      '| Deepest page | Text | Folder | chromium offset | chromium p50 ms | chromium p95 ms | chromium target |',
    );
    expect(lines).toContain(
      '| deepest page: folder | `` | Mail/Local Folders/Inbox/Box-07 | 49900 | 12.3 | 250.0 | missed (250.0 vs 200 ms) |',
    );
  });

  it('leaves the deep-page table out when nothing measured it', () => {
    expect(renderBenchResults([NODE])).not.toContain('Deepest page');
  });
});
