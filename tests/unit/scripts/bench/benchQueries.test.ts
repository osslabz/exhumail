import { describe, expect, it } from 'vitest';
import {
  BENCH_QUERIES,
  DEEP_PAGE_QUERIES,
  deepestOffset,
  percentile,
} from '../../../../scripts/bench/benchQueries';
import {
  MAILBOX_COUNT,
  syntheticMailboxes,
} from '../../../../scripts/bench/syntheticArchive';
import { parseQuery } from '../../../../src/core/query/parseQuery';

describe('percentile', () => {
  const samples = Array.from({ length: 20 }, (_, index) => index + 1);

  it('computes nearest-rank percentiles', () => {
    expect(percentile(samples, 50)).toBe(10);
    expect(percentile(samples, 95)).toBe(19);
    expect(percentile([5], 95)).toBe(5);
  });

  it('sorts a copy and leaves the input alone', () => {
    const shuffled = [3, 1, 2];
    expect(percentile(shuffled, 50)).toBe(2);
    expect(shuffled).toEqual([3, 1, 2]);
  });

  it('throws a RangeError for no samples', () => {
    expect(() => percentile([], 50)).toThrow(RangeError);
  });
});

describe('BENCH_QUERIES', () => {
  it('lists ten queries that parse without warnings', () => {
    expect(BENCH_QUERIES).toHaveLength(10);
    for (const { query } of BENCH_QUERIES) {
      expect(parseQuery(query).warnings, query).toEqual([]);
    }
  });

  it('has unique labels', () => {
    const labels = BENCH_QUERIES.map(({ label }) => label);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe('deepestOffset', () => {
  it.each([
    [0, 0],
    [1, 0],
    [100, 0],
    [101, 100],
    [1_000_000, 999_900],
  ])('starts the last page of %i hits at %i', (total, offset) => {
    expect(deepestOffset(total, 100)).toBe(offset);
  });
});

describe('DEEP_PAGE_QUERIES', () => {
  it('lists six queries that parse without warnings, with unique labels', () => {
    expect(DEEP_PAGE_QUERIES).toHaveLength(6);
    for (const { query } of DEEP_PAGE_QUERIES) {
      expect(parseQuery(query).warnings).toEqual([]);
    }
    expect(new Set(DEEP_PAGE_QUERIES.map(({ label }) => label)).size).toBe(6);
  });

  it('names a folder the generator writes', () => {
    const folders = [
      ...syntheticMailboxes({ messages: MAILBOX_COUNT, seed: 1 }),
    ].map(({ folderPath }) => folderPath);
    for (const { folderPath } of DEEP_PAGE_QUERIES) {
      if (folderPath !== undefined) expect(folders).toContain(folderPath);
    }
  });
});
