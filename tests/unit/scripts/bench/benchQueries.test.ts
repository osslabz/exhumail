import { describe, expect, it } from 'vitest';
import {
  BENCH_QUERIES,
  percentile,
} from '../../../../scripts/bench/benchQueries';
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
